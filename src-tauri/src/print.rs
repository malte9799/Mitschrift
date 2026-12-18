//! Drucken / „Als PDF sichern“ in der Desktop-App.
//!
//! Im Browser druckt Mitschrift den Export über einen unsichtbaren iframe. In WKWebView tut `print()` dort nichts
//! (wry kennt den Druck nur fürs ganze Webview). Deshalb öffnet die App für jeden Druck ein kleines Fenster, das nur
//! den Export zeigt, und ruft darin den Druckdialog des Systems auf. JavaScript ist dort aus; das Fenster hat keine
//! Rechte (es steht in keiner Capability) und lädt seinen Inhalt über das eigene Schema `mitschrift-print`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const SCHEME: &str = "mitschrift-print";

/// Inhalt je Druckfenster (Label → HTML), solange das Fenster offen ist.
#[derive(Default)]
pub struct PrintDocs {
    docs: Mutex<HashMap<String, String>>,
    next: AtomicU32,
}

/// Liefert das HTML des Druckfensters, das gerade lädt.
pub fn serve<R: Runtime>(ctx: UriSchemeContext<'_, R>, _req: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let html = ctx
        .app_handle()
        .state::<PrintDocs>()
        .docs
        .lock()
        .ok()
        .and_then(|d| d.get(ctx.webview_label()).cloned());
    match html {
        Some(html) => tauri::http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .body(html.into_bytes())
            .unwrap(),
        None => tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

fn doc_url() -> String {
    // Eigene Schemata: unter Windows/Android als http://<schema>.localhost, sonst <schema>://localhost.
    if cfg!(windows) {
        format!("http://{SCHEME}.localhost/")
    } else {
        format!("{SCHEME}://localhost/")
    }
}

/// Öffnet ein Fenster mit `html` und darin den Druckdialog. Das Fenster bleibt danach offen (als Vorschau) und
/// verschwindet, wenn man es schließt.
#[tauri::command]
pub fn print_html(app: AppHandle, html: String, title: String) -> Result<(), String> {
    let state = app.state::<PrintDocs>();
    let label = format!("print-{}", state.next.fetch_add(1, Ordering::Relaxed));
    state.docs.lock().map_err(|e| e.to_string())?.insert(label.clone(), html);

    let url = doc_url().parse().map_err(|e| format!("{e}"))?;
    let main = app.get_webview_window("main");
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
        .title(if title.trim().is_empty() { "Drucken".to_string() } else { title })
        .inner_size(820.0, 1000.0)
        .disable_javascript()
        .on_page_load(|win, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            // Kurz warten, damit Bilder und Schriften fertig gesetzt sind, dann drucken (läuft im Hauptthread).
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(400));
                if let Err(e) = win.print() {
                    log::warn!("Drucken fehlgeschlagen: {e}");
                }
            });
        });
    if let Some(main) = &main {
        if let Ok(pos) = main.outer_position() {
            let scale = main.scale_factor().unwrap_or(1.0);
            builder = builder.position(pos.x as f64 / scale + 60.0, pos.y as f64 / scale + 40.0);
        }
    }
    let win = builder.build().map_err(|e| format!("Das Druckfenster ließ sich nicht öffnen: {e}"))?;

    let app2 = app.clone();
    let label2 = label.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            if let Ok(mut docs) = app2.state::<PrintDocs>().docs.lock() {
                docs.remove(&label2);
            }
        }
    });
    Ok(())
}
