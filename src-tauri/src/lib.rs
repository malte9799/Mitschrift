use std::path::PathBuf;

#[cfg(target_os = "macos")]
mod context_menu;

#[cfg(desktop)]
mod agents;
#[cfg(desktop)]
pub mod connectors;
#[cfg(desktop)]
mod print;
#[cfg(target_os = "macos")]
mod secret_file;

use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

/// Legt einen neuen Vault-Ordner `parent/name` an und gibt genau diesen Ordner für das fs-Plugin frei
/// (persisted-scope merkt sich die Freigabe). So braucht die App keinen pauschalen Zugriff auf „Dokumente“:
///
/// - `parent` muss der Dokumente-Ordner sein oder ein Ordner, den der Nutzer schon im Dialog freigegeben hat.
/// - Freigegeben wird nur der neue Ordner, und nur, wenn er neu oder leer ist.
#[tauri::command]
fn create_vault_dir(app: AppHandle, parent: String, name: String) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
    {
        return Err("Bitte gib einen gültigen Namen ein (ohne / \\ : * ? \" < > |, nicht mit Punkt am Anfang).".into());
    }

    let parent = PathBuf::from(&parent)
        .canonicalize()
        .map_err(|_| "Der gewählte Ort existiert nicht.".to_string())?;
    let documents = app.path().document_dir().ok().and_then(|d| d.canonicalize().ok());
    let scope = app.fs_scope();
    if documents.as_deref() != Some(parent.as_path()) && !scope.is_allowed(&parent) {
        return Err("Auf diesen Ort hat Mitschrift keinen Zugriff. Wähle ihn über „Durchsuchen“.".into());
    }

    let target = parent.join(name);
    if target.exists() {
        let empty = std::fs::read_dir(&target)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false);
        if !target.is_dir() || !empty {
            return Err(format!(
                "„{name}“ gibt es dort schon. Öffne ihn mit „Ordner als Vault öffnen“ oder wähle einen anderen Namen."
            ));
        }
    } else {
        std::fs::create_dir(&target).map_err(|e| format!("Der Ordner konnte nicht angelegt werden: {e}"))?;
    }

    scope
        .allow_directory(&target, true)
        .map_err(|e| format!("Freigabe fehlgeschlagen: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Ein Tick im Force-Touch-Trackpad, wenn beim Ziehen etwas einrastet (siehe src/platform/haptic.ts).
/// Synchroner Befehl, läuft also auf dem Hauptthread. Ohne passendes Trackpad und unter Windows/Linux passiert nichts.
#[cfg(desktop)]
#[tauri::command]
fn haptic() {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{
            NSHapticFeedbackManager, NSHapticFeedbackPattern, NSHapticFeedbackPerformanceTime, NSHapticFeedbackPerformer,
        };
        NSHapticFeedbackManager::defaultPerformer()
            .performFeedbackPattern_performanceTime(NSHapticFeedbackPattern::Alignment, NSHapticFeedbackPerformanceTime::Now);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Ein zweiter Start (Windows/Linux öffnen einen Deep Link `mitschrift://auth?…` als neuen Prozess) reicht die Adresse an die
    // laufende App weiter und holt deren Fenster nach vorn. Muss als erstes Plugin stehen.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    let builder = builder
        // Reihenfolge wichtig: persisted-scope merkt sich die Ordner-Freigaben des fs-Plugins über Neustarts hinweg.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        // Updates aus den GitHub-Releases (signiert, siehe plugins.updater in tauri.conf.json) und Neustart danach.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Links im Standard-Browser öffnen (window.open tut in der WebView nichts).
        .plugin(tauri_plugin_opener::init())
        // Rückkehr der Anmeldung über den System-Browser: `mitschrift://auth?r=…&code=…` (Schemas in tauri.conf.json).
        .plugin(tauri_plugin_deep_link::init())
        // Anfragen an KI-Dienste, Kalender, Anki und GitHub ohne CORS-Schranken des Browsers.
        .plugin(tauri_plugin_http::init());

    #[cfg(desktop)]
    let builder = builder
        .manage(connectors::Mcp::default())
        // PDF-Export/Drucken: eigenes Fenster, siehe print.rs.
        .manage(print::PrintDocs::default())
        .register_uri_scheme_protocol(print::SCHEME, print::serve)
        .invoke_handler(tauri::generate_handler![
            create_vault_dir,
            haptic,
            print::print_html,
            connectors::secret_get,
            connectors::secret_set,
            connectors::mcp_start,
            connectors::mcp_stop,
            connectors::mcp_reset_token,
            connectors::mcp_respond,
            agents::agent_list,
            agents::agent_set
        ]);
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![create_vault_dir]);

    builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Windows/Linux: Das Schema zur Laufzeit anmelden (im Installer geschieht das schon; so geht es auch in der Entwicklung).
            #[cfg(all(desktop, any(target_os = "windows", target_os = "linux")))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            // macOS: „Automatisch ausfüllen“ und „Dienste“ aus dem Kontextmenü der WebView nehmen.
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.with_webview(|wv| unsafe { context_menu::install(wv.inner()) });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
