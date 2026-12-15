use std::path::PathBuf;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Reihenfolge wichtig: persisted-scope merkt sich die Ordner-Freigaben des fs-Plugins über Neustarts hinweg.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![create_vault_dir])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
