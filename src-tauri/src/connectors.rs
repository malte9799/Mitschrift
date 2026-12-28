//! Konnektoren der Desktop-App: Zugangsdaten (Schlüsselbund, auf macOS eine geschützte Datei) und ein lokaler MCP-Server für KI-Agenten.
//!
//! Der Server nimmt nur JSON-RPC entgegen und reicht es an die Oberfläche weiter (`mcp://request`);
//! dort liegen die Werkzeuge, damit Agenten denselben Speicher und dasselbe Notizformat benutzen wie die App.
//! `mitschrift --mcp` ist die Brücke für Agenten, die ihre MCP-Server als Programm starten (stdio).

use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

/// Muss zu `identifier` in tauri.conf.json passen – die Brücke läuft ohne Tauri und findet so die Datei der App.
const APP_ID: &str = "dev.maltee.notes";
const PREFERRED_PORT: u16 = 47823;
const MAX_BODY: u64 = 4 * 1024 * 1024;

// ---------- Zugangsdaten ----------

/// Nur diese Einträge darf die Oberfläche lesen und schreiben. `mitschrift-sync-session` ist das Sitzungs-Token des Sync-Kontos,
/// `device-key` der Geräteschlüssel (nur macOS, siehe `src/account/keystore.ts`).
const SECRETS: [&str; 6] = ["anthropic", "openai", "github", "ical", "mitschrift-sync-session", "device-key"];

/// Dienst im Schlüsselbund ist die Kennung der laufenden App: Die Beta (`dev.maltee.notes.beta`) hat eigene Einträge
/// und fragt nicht nach denen der installierten App.
fn entry(app: &AppHandle, name: &str) -> Result<keyring::Entry, String> {
    if !SECRETS.contains(&name) {
        return Err("Unbekannter Eintrag.".into());
    }
    keyring::Entry::new(&app.config().identifier, name).map_err(|e| e.to_string())
}

fn keychain_get(e: &keyring::Entry) -> Result<Option<String>, String> {
    match e.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn keychain_delete(e: &keyring::Entry) -> Result<(), String> {
    match e.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// macOS: Datei statt Schlüsselbund (siehe secret_file.rs).
#[cfg(target_os = "macos")]
impl crate::secret_file::Legacy for keyring::Entry {
    fn get(&self) -> Result<Option<String>, String> {
        keychain_get(self)
    }
    fn delete(&self) -> Result<(), String> {
        keychain_delete(self)
    }
}

#[cfg(target_os = "macos")]
fn secret_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("secrets.json"))
}

#[tauri::command]
pub fn secret_get(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let e = entry(&app, &name)?;
    #[cfg(target_os = "macos")]
    return crate::secret_file::get(&secret_path(&app)?, &name, &e);
    #[cfg(not(target_os = "macos"))]
    {
        keychain_get(&e)
    }
}

/// Leerer Wert löscht den Eintrag.
#[tauri::command]
pub fn secret_set(app: AppHandle, name: String, value: String) -> Result<(), String> {
    let e = entry(&app, &name)?;
    #[cfg(target_os = "macos")]
    return crate::secret_file::set(&secret_path(&app)?, &name, &value, &e);
    #[cfg(not(target_os = "macos"))]
    {
        if value.is_empty() {
            keychain_delete(&e)
        } else {
            e.set_password(&value).map_err(|e| e.to_string())
        }
    }
}

// ---------- MCP-Server ----------

#[derive(Serialize, Deserialize, Clone)]
struct Endpoint {
    port: u16,
    token: String,
}

fn endpoint_file() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join(APP_ID).join("mcp.json"))
}

fn read_endpoint() -> Option<Endpoint> {
    serde_json::from_str(&std::fs::read_to_string(endpoint_file()?).ok()?).ok()
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn write_endpoint(ep: &Endpoint) -> Result<(), String> {
    let path = endpoint_file().ok_or("Kein Konfigurationsordner.")?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
        .open(&path)
        .and_then(|mut f| f.write_all(serde_json::to_string(ep).unwrap().as_bytes()))
        .map_err(|e| e.to_string())
}

type Pending = Arc<Mutex<HashMap<u64, Sender<String>>>>;

#[derive(Default)]
pub struct Mcp {
    server: Mutex<Option<Arc<tiny_http::Server>>>,
    pending: Pending,
}

#[derive(Serialize)]
pub struct McpInfo {
    url: String,
    token: String,
    command: String,
}

/// Unter diesem Pfad starten Agenten die Brücke.
pub fn own_command() -> String {
    // Im AppImage zeigt current_exe in einen wechselnden Einhängepunkt – dort zählt die Datei selbst.
    std::env::var("APPIMAGE").ok().unwrap_or_else(|| {
        std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "mitschrift".into())
    })
}

fn info(ep: &Endpoint) -> McpInfo {
    McpInfo {
        url: format!("http://127.0.0.1:{}/mcp", ep.port),
        token: ep.token.clone(),
        command: own_command(),
    }
}

#[tauri::command]
pub fn mcp_start(app: AppHandle, state: State<'_, Mcp>) -> Result<McpInfo, String> {
    let mut slot = state.server.lock().unwrap();
    let old = read_endpoint();
    if let (Some(_), Some(ep)) = (slot.as_ref(), old.as_ref()) {
        return Ok(info(ep));
    }
    // Schlüssel und Port behalten, damit eingerichtete Agenten weiter funktionieren.
    let token = match &old {
        Some(ep) => ep.token.clone(),
        None => new_token()?,
    };
    let wanted = old.as_ref().map(|e| e.port).unwrap_or(PREFERRED_PORT);
    let server = tiny_http::Server::http(("127.0.0.1", wanted))
        .or_else(|_| tiny_http::Server::http(("127.0.0.1", 0)))
        .map_err(|e| format!("Der Server ließ sich nicht starten: {e}"))?;
    let port = server.server_addr().to_ip().ok_or("Keine Adresse.")?.port();
    let ep = Endpoint { port, token };
    write_endpoint(&ep)?;

    let server = Arc::new(server);
    *slot = Some(server.clone());
    let pending = state.pending.clone();
    let auth = format!("Bearer {}", ep.token);
    std::thread::spawn(move || {
        let ids = Arc::new(AtomicU64::new(1));
        for request in server.incoming_requests() {
            let (app, pending, auth, ids) = (app.clone(), pending.clone(), auth.clone(), ids.clone());
            std::thread::spawn(move || handle(app, request, pending, &auth, port, &ids));
        }
    });
    Ok(info(&ep))
}

#[tauri::command]
pub fn mcp_stop(state: State<'_, Mcp>) {
    if let Some(server) = state.server.lock().unwrap().take() {
        server.unblock();
    }
}

/// Neuer Schlüssel: bisher eingerichtete HTTP-Agenten verlieren den Zugriff.
#[tauri::command]
pub fn mcp_reset_token(app: AppHandle, state: State<'_, Mcp>) -> Result<McpInfo, String> {
    let port = read_endpoint().map(|e| e.port).unwrap_or(PREFERRED_PORT);
    mcp_stop(state);
    write_endpoint(&Endpoint { port, token: new_token()? })?;
    // Der alte Server gibt den Port erst nach einem Moment frei.
    std::thread::sleep(Duration::from_millis(200));
    mcp_start(app.clone(), app.state::<Mcp>())
}

#[tauri::command]
pub fn mcp_respond(state: State<'_, Mcp>, id: u64, body: String) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(body);
    }
}

fn header<'a>(request: &'a tiny_http::Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str())
}

fn reply(request: tiny_http::Request, status: u16, body: String) {
    let kind = tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap();
    let _ = request.respond(
        tiny_http::Response::from_string(body)
            .with_status_code(status)
            .with_header(kind),
    );
}

fn handle(app: AppHandle, mut request: tiny_http::Request, pending: Pending, auth: &str, port: u16, ids: &AtomicU64) {
    // Webseiten dürfen nicht herankommen: kein fremder Origin, kein umgebogener Hostname (DNS-Rebinding).
    let host_ok = matches!(header(&request, "Host"), Some(h) if h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
    if !host_ok || header(&request, "Origin").is_some() {
        return reply(request, 403, String::new());
    }
    if header(&request, "Authorization") != Some(auth) {
        return reply(request, 401, String::new());
    }
    if *request.method() != tiny_http::Method::Post || request.url() != "/mcp" {
        return reply(request, 405, String::new());
    }
    let mut body = String::new();
    if request.as_reader().take(MAX_BODY).read_to_string(&mut body).is_err() {
        return reply(request, 400, String::new());
    }

    let id = ids.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = channel();
    pending.lock().unwrap().insert(id, tx);
    if app.emit("mcp://request", json!({ "id": id, "body": body })).is_err() {
        pending.lock().unwrap().remove(&id);
        return reply(request, 500, String::new());
    }
    match rx.recv_timeout(Duration::from_secs(30)) {
        // Leere Antwort = Benachrichtigung, darauf wird nichts erwidert.
        Ok(out) if out.is_empty() => reply(request, 202, out),
        Ok(out) => reply(request, 200, out),
        Err(_) => {
            pending.lock().unwrap().remove(&id);
            reply(request, 504, String::new())
        }
    }
}

// ---------- stdio-Brücke (`mitschrift --mcp`) ----------

fn forward(line: &str) -> Result<String, String> {
    let ep = read_endpoint().ok_or("Der Agenten-Zugriff ist in Mitschrift nicht eingeschaltet.")?;
    let response = ureq::post(&format!("http://127.0.0.1:{}/mcp", ep.port))
        .timeout(Duration::from_secs(35))
        .set("Authorization", &format!("Bearer {}", ep.token))
        .set("Content-Type", "application/json")
        .send_string(line)
        .map_err(|_| "Mitschrift ist nicht erreichbar. Öffne die App und schalte den Agenten-Zugriff ein.")?;
    response.into_string().map_err(|e| e.to_string())
}

pub fn run_stdio() {
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let answer = match forward(&line) {
            Ok(body) => body,
            Err(message) => match serde_json::from_str::<Value>(&line).ok().and_then(|v| v.get("id").cloned()) {
                Some(id) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": message } }).to_string(),
                None => continue,
            },
        };
        if !answer.is_empty() && writeln!(out, "{answer}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}
