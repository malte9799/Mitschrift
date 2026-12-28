//! macOS: Zugangsdaten in einer nur für den eigenen Benutzer lesbaren Datei statt im Schlüsselbund.
//!
//! Ohne Apple-Team-ID merkt sich der Schlüsselbund „Immer erlauben“ nur für genau einen Build (`cdhash` in der
//! Partitionsliste) und fragt nach jedem Update erneut nach dem Passwort. Vorhandene Einträge ziehen beim ersten Lesen um.

use std::collections::BTreeMap;
use std::fs;
use std::io::{ErrorKind, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::sync::Mutex;

/// Der bisherige Eintrag im Schlüsselbund.
pub trait Legacy {
    fn get(&self) -> Result<Option<String>, String>;
    fn delete(&self) -> Result<(), String>;
}

/// `None` heißt „gelöscht“: dann wird nicht mehr im Schlüsselbund nachgesehen.
type Secrets = BTreeMap<String, Option<String>>;

static LOCK: Mutex<()> = Mutex::new(());

/// Eine unlesbare oder kaputte Datei ist ein Fehler – sie wird nie mit einer leeren überschrieben.
fn load(path: &Path) -> Result<Secrets, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(Secrets::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Erst daneben schreiben, dann umbenennen: ein Abbruch lässt die alte Datei ganz.
fn save(path: &Path, secrets: &Secrets) -> Result<(), String> {
    let io = |e: std::io::Error| e.to_string();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(io)?;
    }
    let tmp = path.with_extension("tmp");
    let _ = fs::remove_file(&tmp);
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(io)?;
    file.write_all(&serde_json::to_vec(secrets).map_err(|e| e.to_string())?).map_err(io)?;
    file.sync_all().map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

pub fn get(path: &Path, name: &str, legacy: &impl Legacy) -> Result<Option<String>, String> {
    let _guard = LOCK.lock().map_err(|e| e.to_string())?;
    let mut secrets = load(path)?;
    if let Some(value) = secrets.get(name) {
        return Ok(value.clone());
    }
    let Some(value) = legacy.get()? else { return Ok(None) };
    secrets.insert(name.into(), Some(value.clone()));
    save(path, &secrets)?;
    // Erst nach dem Sichern löschen. Misslingt das, bleibt nur ein ungenutzter Eintrag zurück.
    let _ = legacy.delete();
    Ok(Some(value))
}

/// Leerer Wert löscht den Eintrag.
pub fn set(path: &Path, name: &str, value: &str, legacy: &impl Legacy) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|e| e.to_string())?;
    let mut secrets = load(path)?;
    secrets.insert(name.into(), (!value.is_empty()).then(|| value.into()));
    save(path, &secrets)?;
    let _ = legacy.delete();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    struct Fake(RefCell<Result<Option<String>, String>>);
    impl Legacy for Fake {
        fn get(&self) -> Result<Option<String>, String> {
            self.0.borrow().clone()
        }
        fn delete(&self) -> Result<(), String> {
            *self.0.borrow_mut() = Ok(None);
            Ok(())
        }
    }

    fn file(test: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mitschrift-secrets-{test}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("secrets.json")
    }

    #[test]
    fn moves_the_keychain_entry_once() {
        let path = file("move");
        let old = Fake(RefCell::new(Ok(Some("geheim".into()))));
        assert_eq!(get(&path, "github", &old).unwrap().as_deref(), Some("geheim"));
        assert_eq!(*old.0.borrow(), Ok(None));
        assert_eq!(get(&path, "github", &old).unwrap().as_deref(), Some("geheim"));
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn denied_keychain_changes_nothing() {
        let path = file("denied");
        let old = Fake(RefCell::new(Err("verweigert".into())));
        assert!(get(&path, "github", &old).is_err());
        assert!(!path.exists());
    }

    #[test]
    fn deleted_entries_do_not_come_back() {
        let path = file("delete");
        set(&path, "github", "", &Fake(RefCell::new(Ok(None)))).unwrap();
        let stale = Fake(RefCell::new(Ok(Some("alt".into()))));
        assert_eq!(get(&path, "github", &stale).unwrap(), None);
    }

    #[test]
    fn broken_file_is_never_overwritten() {
        let path = file("broken");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "kaputt").unwrap();
        let old = Fake(RefCell::new(Ok(None)));
        assert!(get(&path, "github", &old).is_err());
        assert!(set(&path, "github", "neu", &old).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "kaputt");
    }
}
