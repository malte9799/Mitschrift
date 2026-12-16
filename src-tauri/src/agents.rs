//! Mitschrift mit einem Klick bei KI-Programmen als MCP-Server eintragen und wieder austragen.
//!
//! Claude Code wird über seine eigene Kommandozeile eingerichtet (die Datei schreibt es selbst laufend neu).
//! Bei den anderen wird nur der Eintrag `mitschrift` in der Konfigurationsdatei geändert –
//! alles andere bleibt stehen, vorher entsteht eine Sicherungskopie.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use serde_json::{Map, Value, json};
use toml_edit::{Array, DocumentMut, Item, Table, value};

const NAME: &str = "mitschrift";

#[derive(Clone, Copy)]
enum Kind {
    /// Kommandozeile zum Ändern, `file` nur zum Lesen.
    Cli(&'static str),
    /// Konfigurationsdatei mit `mcpServers`.
    Json,
    /// Codex: `[mcp_servers.…]` in `config.toml`.
    Toml,
}

struct Agent {
    id: &'static str,
    label: &'static str,
    kind: Kind,
    file: PathBuf,
}

fn agents(home: &Path, config: &Path) -> [Agent; 4] {
    [
        Agent { id: "claude-desktop", label: "Claude Desktop", kind: Kind::Json, file: config.join("Claude/claude_desktop_config.json") },
        Agent { id: "claude-code", label: "Claude Code", kind: Kind::Cli("claude"), file: home.join(".claude.json") },
        Agent { id: "codex", label: "Codex", kind: Kind::Toml, file: home.join(".codex/config.toml") },
        Agent { id: "cursor", label: "Cursor", kind: Kind::Json, file: home.join(".cursor/mcp.json") },
    ]
}

/// Eine App aus dem Dock hat nur einen knappen `PATH` – die üblichen Installationsorte dazunehmen.
fn search_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for extra in [".local/bin", ".claude/local", ".codex/bin", ".npm-global/bin", ".bun/bin", "AppData/Roaming/npm"] {
        dirs.push(home.join(extra));
    }
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    dirs
}

fn find_program(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let names = if cfg!(windows) { vec![format!("{name}.exe"), format!("{name}.cmd")] } else { vec![name.to_string()] };
    dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

/// Der eingetragene Programmpfad, falls Mitschrift schon eingetragen ist.
fn registered(agent: &Agent) -> Option<String> {
    let raw = std::fs::read_to_string(&agent.file).ok()?;
    if matches!(agent.kind, Kind::Toml) {
        let doc: DocumentMut = raw.parse().ok()?;
        return Some(doc.get("mcp_servers")?.get(NAME)?.get("command")?.as_str()?.to_string());
    }
    let value: Value = serde_json::from_str(&raw).ok()?;
    Some(value.get("mcpServers")?.get(NAME)?.get("command")?.as_str()?.to_string())
}

#[derive(Serialize)]
pub struct AgentStatus {
    id: &'static str,
    label: &'static str,
    /// `missing` = nicht installiert · `available` · `connected` · `outdated` (zeigt auf eine andere Mitschrift-Datei).
    state: &'static str,
}

fn state(agent: &Agent, command: &str, dirs: &[PathBuf]) -> &'static str {
    match registered(agent) {
        Some(c) if c == command => "connected",
        Some(_) => "outdated",
        None => {
            let installed = match agent.kind {
                Kind::Cli(bin) => find_program(bin, dirs).is_some(),
                Kind::Json | Kind::Toml => agent.file.parent().is_some_and(Path::is_dir),
            };
            if installed { "available" } else { "missing" }
        }
    }
}

/// Datei lesen, mit `change` umbauen und sicher zurückschreiben (Sicherungskopie, dann atomar ersetzen).
/// Liefert `change` nichts, war die Datei nicht zu verstehen und bleibt unverändert.
fn rewrite(file: &Path, change: impl FnOnce(&str) -> Option<String>) -> Result<(), String> {
    // Verknüpfte Dateien (Dotfiles) am Ziel ändern, nicht die Verknüpfung ersetzen.
    let file = file.canonicalize().unwrap_or_else(|_| file.to_path_buf());
    let old = match std::fs::read_to_string(&file) {
        Ok(raw) => Some(raw),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("{} ist nicht lesbar: {e}", file.display())),
    };
    let new = change(old.as_deref().unwrap_or(""))
        .ok_or_else(|| format!("{} ließ sich nicht lesen und bleibt unverändert. Bitte dort von Hand eintragen.", file.display()))?;

    let fail = |e: std::io::Error| format!("{} ließ sich nicht schreiben: {e}", file.display());
    std::fs::create_dir_all(file.parent().unwrap_or(Path::new("."))).map_err(fail)?;
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let temp = file.with_file_name(format!("{name}.mitschrift-tmp"));
    if old.is_some() {
        std::fs::copy(&file, file.with_file_name(format!("{name}.mitschrift-backup"))).map_err(fail)?;
        // Kopie zuerst, damit die neue Datei dieselben Rechte behält.
        std::fs::copy(&file, &temp).map_err(fail)?;
    }
    std::fs::write(&temp, new).map_err(fail)?;
    std::fs::rename(&temp, &file).map_err(fail)
}

/// Eintrag setzen (`Some`) oder entfernen (`None`).
fn edit_json(file: &Path, command: Option<&str>) -> Result<(), String> {
    rewrite(file, |raw| {
        let mut root: Value = if raw.trim().is_empty() { json!({}) } else { serde_json::from_str(raw).ok()? };
        let servers = root
            .as_object_mut()?
            .entry("mcpServers")
            .or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut()?;
        match command {
            Some(c) => {
                servers.insert(NAME.into(), json!({ "command": c, "args": ["--mcp"] }));
            }
            None => {
                servers.shift_remove(NAME);
            }
        }
        Some(serde_json::to_string_pretty(&root).ok()? + "\n")
    })
}

/// Wie [`edit_json`], für `config.toml` von Codex. Kommentare und Reihenfolge bleiben.
fn edit_toml(file: &Path, command: Option<&str>) -> Result<(), String> {
    rewrite(file, |raw| {
        let mut doc: DocumentMut = raw.parse().ok()?;
        let servers = doc.entry("mcp_servers").or_insert_with(|| {
            let mut table = Table::new();
            table.set_implicit(true);
            Item::Table(table)
        });
        let servers = servers.as_table_like_mut()?;
        match command {
            Some(c) => {
                let mut entry = Table::new();
                entry["command"] = value(c);
                entry["args"] = value(Array::from_iter(["--mcp"]));
                servers.insert(NAME, Item::Table(entry));
            }
            None => {
                servers.remove(NAME);
            }
        }
        Some(doc.to_string())
    })
}

fn run_cli(program: &Path, args: &[&str], dirs: &[PathBuf]) -> Result<(), String> {
    let path: OsString = std::env::join_paths(dirs).map_err(|e| e.to_string())?;
    let out = Command::new(program)
        .args(args)
        .env("PATH", path)
        .output()
        .map_err(|e| format!("{} ließ sich nicht starten: {e}", program.display()))?;
    if out.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().chars().take(200).collect())
}

fn apply(agent: &Agent, command: &str, connect: bool, dirs: &[PathBuf]) -> Result<(), String> {
    match agent.kind {
        Kind::Json => edit_json(&agent.file, connect.then_some(command)),
        Kind::Toml => edit_toml(&agent.file, connect.then_some(command)),
        Kind::Cli(bin) => {
            let program = find_program(bin, dirs).ok_or_else(|| format!("{} wurde nicht gefunden.", agent.label))?;
            // Gilt dann in jedem Projekt.
            let scope: &[&str] = &["--scope", "user"];
            let remove = [&["mcp", "remove"], scope, &[NAME]].concat();
            if !connect {
                return run_cli(&program, &remove, dirs);
            }
            if registered(agent).is_some() {
                run_cli(&program, &remove, dirs)?;
            }
            run_cli(&program, &[&["mcp", "add"], scope, &[NAME, "--", command, "--mcp"]].concat(), dirs)
        }
    }
}

fn dirs_for_user() -> Result<(PathBuf, PathBuf), String> {
    Ok((dirs::home_dir().ok_or("Kein Benutzerordner.")?, dirs::config_dir().ok_or("Kein Konfigurationsordner.")?))
}

#[tauri::command(async)]
pub fn agent_list() -> Result<Vec<AgentStatus>, String> {
    let (home, config) = dirs_for_user()?;
    let (command, dirs) = (crate::connectors::own_command(), search_dirs(&home));
    Ok(agents(&home, &config).iter().map(|a| AgentStatus { id: a.id, label: a.label, state: state(a, &command, &dirs) }).collect())
}

#[tauri::command(async)]
pub fn agent_set(id: String, connect: bool) -> Result<(), String> {
    let (home, config) = dirs_for_user()?;
    let agent = agents(&home, &config).into_iter().find(|a| a.id == id).ok_or("Unbekanntes Programm.")?;
    apply(&agent, &crate::connectors::own_command(), connect, &search_dirs(&home))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mitschrift-agents-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn json_keeps_everything_else() {
        let dir = temp("keep");
        let file = dir.join("mcp.json");
        let before = r#"{"zeta":1,"mcpServers":{"other":{"command":"x"}},"alpha":2}"#;
        std::fs::write(&file, before).unwrap();
        edit_json(&file, Some("/app")).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["mitschrift"]["command"], "/app");
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
        assert_eq!(v.as_object().unwrap().keys().collect::<Vec<_>>(), ["zeta", "mcpServers", "alpha"]);
        assert_eq!(std::fs::read_to_string(dir.join("mcp.json.mitschrift-backup")).unwrap(), before);
        edit_json(&file, None).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert!(v["mcpServers"].get("mitschrift").is_none());
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
    }

    #[test]
    fn broken_file_stays_untouched() {
        let file = temp("broken").join("mcp.json");
        std::fs::write(&file, "{ nicht json").unwrap();
        assert!(edit_json(&file, Some("/app")).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ nicht json");
    }

    #[test]
    fn state_follows_the_file() {
        let dir = temp("state");
        let all = agents(&dir, &dir.join("config"));
        let cursor = &all[3];
        assert_eq!(state(cursor, "/app", &[]), "missing");
        std::fs::create_dir_all(dir.join(".cursor")).unwrap();
        assert_eq!(state(cursor, "/app", &[]), "available");
        apply(cursor, "/app", true, &[]).unwrap();
        assert_eq!(state(cursor, "/app", &[]), "connected");
        assert_eq!(state(cursor, "/neu", &[]), "outdated");
    }

    #[test]
    fn toml_keeps_comments() {
        let file = temp("toml").join("config.toml");
        let before = "# mein Kommentar\nmodel = \"x\"\n\n[mcp_servers.other]\ncommand = \"y\"\n";
        std::fs::write(&file, before).unwrap();
        edit_toml(&file, Some("/a b/app")).unwrap();
        let after = std::fs::read_to_string(&file).unwrap();
        assert!(after.starts_with(before), "{after}");
        assert!(after.contains("[mcp_servers.mitschrift]"), "{after}");
        edit_toml(&file, None).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), before);
    }

    /// Gegen die echten Kommandozeilen, aber in einem leeren Wegwerf-Benutzerordner.
    #[test]
    #[ignore = "braucht claude; HOME auf einen leeren Ordner setzen"]
    fn real_clis() {
        let home = PathBuf::from(std::env::var("HOME").unwrap());
        assert!(home.starts_with(std::env::var("MITSCHRIFT_TEST_ROOT").unwrap()));
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        let dirs = search_dirs(&PathBuf::from(std::env::var("MITSCHRIFT_REAL_HOME").unwrap()));
        for agent in agents(&home, &home.join("config")).iter().filter(|a| matches!(a.kind, Kind::Cli(_))) {
            apply(agent, "/tmp/a b/mitschrift", true, &dirs).unwrap();
            assert_eq!(state(agent, "/tmp/a b/mitschrift", &dirs), "connected", "{}", agent.id);
            apply(agent, "/neu", true, &dirs).unwrap();
            assert_eq!(state(agent, "/neu", &dirs), "connected", "{}", agent.id);
            apply(agent, "/neu", false, &dirs).unwrap();
            assert_eq!(state(agent, "/neu", &dirs), "available", "{}", agent.id);
        }
    }
}
