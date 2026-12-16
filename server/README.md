# Mitschrift Sync – Server (Prototyp)

Cloudflare Worker + Durable Object (SQLite). Der Server speichert nur **verschlüsselte** Updates und reicht sie live
weiter. Konzept: `docs/sync-konzept.md`.

## Einrichten (lokal)

```sh
pnpm install
cp server/.dev.vars.example server/.dev.vars          # BETTER_AUTH_SECRET setzen (mind. 32 zufällige Zeichen)
pnpm --filter mitschrift-sync-server db:migrate:local   # legt die lokale D1 an (Konten, Bereiche, Mitglieder)
pnpm --filter mitschrift-sync-server dev                # Worker auf http://localhost:8787
pnpm dev                                                # App auf http://localhost:5190, /api geht zum Worker
```

Anmelden: Einstellungen → Konto → „Anmelden“. Ohne `RESEND_API_KEY` steht der 6-stellige Code im Log von
`wrangler dev` (`Anmeldecode für …`). Soziale Anmeldung erscheint nur für Anbieter, deren `*_CLIENT_ID`/`*_CLIENT_SECRET`
in `.dev.vars` stehen; in der Entwicklung `BETTER_AUTH_URL=http://localhost:5190` setzen, damit OAuth-Rückläufe über den
Vite-Proxy laufen.

Zwei Fenster ausprobieren:

1. Fenster 1: anmelden, Einstellungen → Speicher → „Sync (Prototyp)“ → „Bereich erstellen“, dann „Einladungslink erstellen“.
2. Fenster 2 (anderes Browserprofil bzw. privates Fenster, damit es eigene Daten hat, und anderes Konto): Link öffnen,
   anmelden, Beitritt bestätigen – oder den Link in den Einstellungen einfügen.
3. Eine Notiz öffnen: Text und Cursor erscheinen live im anderen Fenster.

Prototyp-Bereiche ohne Eintrag in D1 (vor den Konten angelegt) funktionieren nicht mehr und müssen neu erstellt werden.

## Einrichten (Produktion)

```sh
pnpm --filter mitschrift-sync-server exec wrangler d1 create mitschrift-sync   # ID in wrangler.toml (database_id) eintragen
pnpm --filter mitschrift-sync-server db:migrate:remote
cd server && pnpm exec wrangler secret put BETTER_AUTH_SECRET   # ebenso RESEND_API_KEY, MAIL_FROM und die Anbieter-Secrets
pnpm --filter mitschrift-sync-server deploy
```

In `wrangler.toml` die Route `notes.maltee.dev/api/*` eintragen (Zone `maltee.dev`, DNS-Eintrag proxied). Alles außer
`/api/*` geht weiter an GitHub Pages. Für Resend die Absender-Domain verifizieren. `ALLOW_LOCAL_ORIGINS` nicht setzen.
Neue Migrationen: Dateien in `migrations/` ablegen und `db:migrate:remote` erneut ausführen.

## Schnittstelle

Anmeldung: Better Auth unter `/api/auth/*` (E-Mail-Code, Google/Apple/GitHub/Microsoft, Bearer-Token für Tauri),
`GET /api/auth-config` meldet die aktivierten Anbieter. Web nutzt das Cookie, die App `Authorization: Bearer …`.

Alles unten verlangt Anmeldung (401) und Mitgliedschaft im Bereich (403):

- `POST /api/spaces` – neuen Bereich anlegen (Aufrufer wird Besitzer; `canCreateSpace` später mit Abo-Prüfung).
- `GET /api/spaces/:id/me` – eigene Rolle (`owner|editor|viewer`).
- `POST /api/spaces/:id/invites` `{role: 'editor'|'viewer'}` (Besitzer) – Einladung, einmalig, 7 Tage; gespeichert wird nur der Hash.
- `POST /api/invites/accept` `{token}` – Einladung einlösen, Mitglied werden.
- `POST /api/spaces/:id/ticket` – Einmal-Ticket (60 s) für den WebSocket.
- `GET /api/spaces/:id/ws?ticket=…` – WebSocket (Hibernation API). Nachrichten sind JSON:
  `{t:'update', id, docId, data}` → `{t:'ack', id, seq}`; andere Clients bekommen `{t:'update', seq, docId, data}`.
  `{t:'aware', data}` (Cursor) wird nur weitergereicht. Betrachter dürfen keine `update` senden (`{t:'error'}`).
- `GET /api/spaces/:id/updates?since=N&limit=…` – Log seitenweise (`{updates, more}`), alle Rollen.
- `POST /api/spaces/:id/compact` `{docId, upToSeq, data}` (Bearbeiter+) – ersetzt ältere Zeilen eines Dokuments durch einen Schnappschuss.
- `DELETE /api/account` – Konto löschen: Sitzungen, Mitgliedschaften, Einladungen, eigene Bereiche (D1-Zeilen und Daten im Durable Object).

Das Durable Object ist nur über den Worker erreichbar; der Worker setzt die Rolle (`x-space-role`), dem Client wird nie vertraut.
`data` ist Base64 von AES-GCM-Chiffretext; `docId` ein HMAC, keine Notiz-ID. Der Bereichs-Schlüssel steht nur im Link
(`#sync=<Bereich>.<Schlüssel>.<Einladung>`) und erreicht den Server nie. Limits siehe `src/store.ts`.

## Tests

```sh
pnpm test                                   # im Projektstamm: Krypto, Speicher/Protokoll, Rollen/Einladungen/Tickets (SQLite), Sync-Engine
pnpm --filter mitschrift-sync-server smoke  # Rauchtest gegen echtes `wrangler dev` (Port 8788, eigene lokale D1, räumt auf)
```

## Deploy

`pnpm --filter mitschrift-sync-server deploy` veröffentlicht den Worker (siehe oben).
