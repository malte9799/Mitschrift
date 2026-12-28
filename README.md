# Mitschrift

Schlichte Mitschriften-App im Stil von Craft – mit interaktiven, animierten Lern-Blöcken.
Entstanden aus dem Artikel-Editor des Schule-Projekts.

```bash
pnpm install
pnpm dev          # Web http://localhost:5190
pnpm build
```

Die Web-App läuft komplett statisch (local-first, IndexedDB im Browser) und wird bei jedem Push
auf `main` per GitHub-Action automatisch auf **GitHub Pages** deployt: https://notes.maltee.dev

## Desktop-App (Tauri)

```bash
pnpm app:dev        # App mit Live-Reload
pnpm app:build      # Release-Build in src-tauri/target/release/bundle/
```

Die App speichert wahlweise im App-Speicher oder in einem Ordner (`.md`-Dateien, Mitschrift-Daten
versteckt in `.mitschrift/`). Fertige Builds für macOS, Windows und Linux gibt es unter
[Releases](https://github.com/malte9799/Mitschrift/releases).

**Neues Release:** Version in `package.json` und `src-tauri/Cargo.toml` erhöhen, committen, dann
`git tag vX.Y.Z && git push origin vX.Y.Z`. Die Action `release.yml` baut alle Plattformen und
veröffentlicht das Release.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/app/` | Shell: Notizleiste, Notizseite, Modus-Umschalter, Theme, Willkommens-Notiz, Kalender |
| `src/editor/` | Tiptap-Editor (aus Schule portiert): Slash-Menü, Plus/Griff, Rubber-Band-Auswahl, Bubble-Toolbar, rechte Leiste |
| `src/editor/blockTypes.ts` | **Zentrale Block-Registry** – jeder einfügbare Block steht hier |
| `src/blocks/` | Interaktive Lern-Blöcke, je Ordner Node + React-View |
| `src/storage/` | `StorageAdapter`-Schnittstelle + IndexedDB-Umsetzung (local-first) |

## Konnektoren (nur Desktop-App)

Auf der Seite **Verbinden** in der Seitenleiste (`src/app/ConnectPage.tsx`, früher Einstellungen → Konnektoren):

- **KI-Agenten** – Claude Desktop, Claude Code, Codex und Cursor per Klick verbinden (`src-tauri/src/agents.rs`). Dahinter ein lokaler MCP-Server (`src/connectors/mcp.ts`, `src-tauri/src/connectors.rs`). Claude, Codex, Cursor u. a.
  suchen und lesen Notizen, auf Wunsch legen sie auch an und ergänzen. Nur auf `127.0.0.1`, mit Schlüssel, nur solange die App läuft.
  Freigabe: alle Dokumente, ausgewählte Dokumente (mit Unterseiten) oder nur Tagesnotizen, je Vault (`src/connectors/scope.ts`).
- **KI-Assistent** (⌥⌘A) – Claude, OpenAI oder Ollama: Zusammenfassung, eigene Fragen und Lern-Blöcke (Karteikarten, Quiz,
  Lückentext, Zuordnen, Reihenfolge, offene Fragen) aus der Notiz oder zu einem Thema.
- **Fragen in der Notiz** (⌥⌘↩ oder `/Frage beantworten`) – die Antwort erscheint unter der Frage. Grundlage sind Text und
  Anhänge (PDF, Bilder, Word, PowerPoint, Excel, Text). Ollama liest keine PDFs.
- **Programme** – Kalender-Abos (iCal), Anki (AnkiConnect), GitHub (Link-Status, eigene Issues).

API-Schlüssel, Token und Kalender-Adressen liegen im Schlüsselbund des Systems, auf macOS in einer nur für dich lesbaren Datei im App-Ordner.

## Kalender-Integrationen

Der Kalender (`/kalender`) kann Termine aus externen Quellen einblenden, je mit eigenem
Ein/Aus-Schalter (`src/app/integrations.ts`):

- **Untis** – vorerst entfernt (war eine kleine lokale Express-API in `server/`, Zugangsdaten
  durften nicht in den Browser). Der Quell-Typ `untis` bleibt für alte Termine im Datenschema.
- **itslearning** – nur als Platzhalter vorbereitet (Toggle + Typ vorhanden). itslearning verlangt für
  die offizielle REST-API meist eine Registrierung auf Schul-/Organisationsebene; ohne eigenen Zugang
  bliebe hier nur ein persönlicher iCal-Kalender-Export als Alternative.

## Bearbeiten vs. Lernen

Oben in der Leiste umschalten. Im Lernmodus ist der Editor schreibgeschützt, und die
Lern-Blöcke werden zu Übungen:

- **Aufklappen** – startet zugeklappt, zum Selbst-Abfragen
- **Lücke** – markierter Text (Toolbar-Symbol oder ⌘⇧L) wird zum Eingabefeld mit Prüfung
- **Karteikarten** – Stapel mit 3D-Umdrehen, „Gewusst“/„Nochmal“
- **Quiz** – Multiple Choice mit Erklärung und Auswertung

## Neuen Block hinzufügen

1. `src/blocks/<name>/` mit Tiptap-Node + React-NodeView anlegen (`useEditable(editor)` liefert den Modus)
2. In `src/blocks/index.ts` registrieren
3. Eintrag in `src/editor/blockTypes.ts` + Vorschau in `BlockThumbnails.tsx`

## Später

- **Diagramme/Visuals** – Schritte, Timeline, Stack, Balken, Zuordnen; animiert beim Scrollen (Vorlagen: `Schule/src/components/viz/*`)
- **Layout-Blöcke** – Karten, Spalten, Tabs, Seiten-in-Seiten wie Craft
- **Code & Mathe** – Syntax-Highlighting (lowlight), KaTeX, ausführbare Snippets
- **Mobil** – Tauri für iOS und Android
- Sync, Markdown-Import/-Export, Ordner/Tags in der Oberfläche, Bilder per Drag & Paste

## Lizenz

[CC BY-NC 4.0](LICENSE) – Namensnennung, nicht kommerziell. Teilen und Bearbeiten ist erlaubt,
solange der Urheber genannt wird und keine kommerzielle Nutzung stattfindet.
