# Mitschrift Sync – Server (Prototyp)

Cloudflare Worker + Durable Object (SQLite). Der Server speichert nur **verschlüsselte** Updates und reicht sie live
weiter. Konzept: `docs/sync-konzept.md`.

## Lokal ausprobieren (zwei Fenster)

```sh
pnpm install
pnpm --filter mitschrift-sync-server dev   # Worker auf http://localhost:8787
pnpm dev                                   # App auf http://localhost:5190, /api wird zum Worker weitergeleitet
```

1. Fenster 1: Einstellungen → Speicher → „Sync (Prototyp)“ → „Bereich erstellen“, Link kopieren.
2. Fenster 2 (anderes Browserprofil bzw. privates Fenster, damit es eigene Daten hat): Link öffnen und den Beitritt
   bestätigen – oder in den Einstellungen einfügen.
3. Eine Notiz öffnen: Text und Cursor erscheinen live im anderen Fenster. Netz ausschalten (DevTools → Offline) und
   weiterschreiben – beim Wiederverbinden gehen die Änderungen raus.

## Schnittstelle

- `GET /api/spaces/:id/ws` – WebSocket (Hibernation API). Nachrichten sind JSON:
  `{t:'update', id, docId, data}` → `{t:'ack', id, seq}`; andere Clients bekommen `{t:'update', seq, docId, data}`.
  `{t:'aware', data}` (Cursor) wird nur weitergereicht.
- `GET /api/spaces/:id/updates?since=N&limit=…` – Log seitenweise (`{updates, more}`).
- `POST /api/spaces/:id/compact` `{docId, upToSeq, data}` – ersetzt ältere Zeilen eines Dokuments durch einen
  verschlüsselten Schnappschuss.

`data` ist Base64 von AES-GCM-Chiffretext; `docId` ein HMAC, keine Notiz-ID. Limits siehe `src/store.ts`.
**Noch keine Anmeldung** (`// TODO Auth` in `src/space.ts`): geschützt nur durch die zufällige 128-Bit-Bereichs-ID.

## Tests

```sh
pnpm test   # im Projektstamm: Crypto, Speicher/Protokoll, Sync-Engine mit zwei simulierten Clients
```

## Deploy

```sh
pnpm --filter mitschrift-sync-server deploy
```

In `wrangler.toml` die Route `notes.maltee.dev/api/*` eintragen (Zone `maltee.dev`, Domain läuft schon über
Cloudflare). Alles außer `/api/*` geht weiter an GitHub Pages.
