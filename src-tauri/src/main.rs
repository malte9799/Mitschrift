// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Als Brücke für KI-Agenten gestartet: kein Fenster, nur stdin/stdout.
    #[cfg(desktop)]
    if std::env::args().any(|a| a == "--mcp") {
        return mitschrift_lib::connectors::run_stdio();
    }
    mitschrift_lib::run();
}
