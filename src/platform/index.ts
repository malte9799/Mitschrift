/**
 * Läuft Mitschrift als native App (Tauri: macOS, Windows, Linux, später iOS/Android) statt im Browser?
 * Dann gibt es echten Dateizugriff, und PWA-Dinge (Service Worker, „App installieren“) entfallen.
 */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Wie der eingebaute Speicher (IndexedDB) heißt – in der App liegt er im App-Ordner, nicht „im Browser“. */
export const builtinStorageName = isTauri ? 'App-Speicher' : 'Browser-Speicher';
