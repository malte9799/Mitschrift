//! macOS: Aufräumen des System-Kontextmenüs der WebView.
//!
//! Bei markiertem Text und in Eingabefeldern zeigt die App bewusst das Menü von macOS (Nachschlagen,
//! Schreibtools, Rechtschreibung …). AppKit hängt dort aber auch „Automatisch ausfüllen“ und „Dienste“ an –
//! in einer Notiz-App nur Ballast. Die Web-Seite kann daran nichts ändern, deshalb nativ:
//! `willOpenMenu:withEvent:` ruft AppKit direkt vor dem Anzeigen auf, nachdem WebKit das Menü gebaut hat.

use std::ffi::c_void;
use std::sync::OnceLock;

use objc2::ffi;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{msg_send, sel};
use objc2_app_kit::{NSMenu, NSMenuItem, NSUserInterfaceItemIdentification};

/// Oberklasse der WebView-Klasse (WKWebView) – deren `willOpenMenu:withEvent:` rufen wir zuerst auf.
static SUPERCLASS: OnceLock<usize> = OnceLock::new();

/// Hängt die Methode an die Klasse der WebView (einmalig, auf dem Haupt-Thread aufrufen).
///
/// # Safety
/// `webview` muss ein gültiges `WKWebView`-Objekt sein.
pub unsafe fn install(webview: *mut c_void) {
    if webview.is_null() || SUPERCLASS.get().is_some() {
        return;
    }
    unsafe {
        let obj = &*(webview as *const AnyObject);
        let cls = obj.class();
        let Some(superclass) = cls.superclass() else { return };
        SUPERCLASS.get_or_init(|| superclass as *const AnyClass as usize);
        let imp: Imp = std::mem::transmute(
            will_open_menu as unsafe extern "C-unwind" fn(&AnyObject, Sel, &NSMenu, *mut AnyObject),
        );
        // Wry definiert die Methode nicht selbst; gäbe es sie schon, ändert class_addMethod nichts.
        ffi::class_addMethod(
            cls as *const AnyClass as *mut AnyClass,
            sel!(willOpenMenu:withEvent:),
            imp,
            c"v@:@@".as_ptr(),
        );
    }
}

unsafe extern "C-unwind" fn will_open_menu(this: &AnyObject, _cmd: Sel, menu: &NSMenu, event: *mut AnyObject) {
    if let Some(&superclass) = SUPERCLASS.get() {
        let superclass = unsafe { &*(superclass as *const AnyClass) };
        let _: () = unsafe { msg_send![super(this, superclass), willOpenMenu: menu, withEvent: event] };
    }
    // „Dienste“ sind für AppKit Kontextmenü-Plug-ins: gar nicht erst anhängen lassen …
    menu.setAllowsContextMenuPlugIns(false);
    // … und was schon drin ist, entfernen.
    clean(menu);
}

fn unwanted(item: &NSMenuItem) -> bool {
    let id = item.identifier().map(|s| s.to_string().to_lowercase()).unwrap_or_default();
    let title = item.title().to_string();
    if cfg!(debug_assertions) {
        log::info!("Kontextmenü-Eintrag: {title:?} ({id})");
    }
    id.contains("autofill")
        || id.contains("service")
        || matches!(title.as_str(), "AutoFill" | "Automatisch ausfüllen" | "Services" | "Dienste")
}

fn clean(menu: &NSMenu) {
    let items = menu.itemArray();
    let mut kept: Vec<Retained<NSMenuItem>> = Vec::new();
    for item in items.iter() {
        if unwanted(&item) {
            menu.removeItem(&item);
        } else {
            kept.push(item);
        }
    }
    // Trennlinien aufräumen: keine am Anfang, am Ende oder doppelt.
    let mut prev_sep = true;
    for item in &kept {
        let sep = item.isSeparatorItem();
        if sep && prev_sep {
            menu.removeItem(item);
            continue;
        }
        prev_sep = sep;
    }
    let items = menu.itemArray();
    if let Some(last) = items.lastObject() {
        if last.isSeparatorItem() {
            menu.removeItem(&last);
        }
    }
}
