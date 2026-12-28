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

1. Fenster 1: anmelden, Verschlüsselung einrichten (Wiederherstellungsschlüssel sichern), Einstellungen → Speicher → „Sync (Prototyp)“ → „Bereich erstellen“, dann „Einladungslink erstellen“.
2. Fenster 2 (anderes Browserprofil bzw. privates Fenster, damit es eigene Daten hat, und anderes Konto): Link öffnen,
   anmelden, Verschlüsselung einrichten, Beitritt bestätigen – oder den Link in den Einstellungen einfügen. Fenster 1 gibt den Schlüssel
   automatisch frei, sobald es online ist („Warte auf Freigabe …“ in Fenster 2).
3. Eine Notiz öffnen: Text und Cursor erscheinen live im anderen Fenster.

Prototyp-Bereiche ohne Eintrag in D1 (vor den Konten angelegt) funktionieren nicht mehr und müssen neu erstellt werden. Bereiche aus Phase 1 (Geheimnis noch im lokalen Speicher) werden beim ersten Start migriert.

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

## Desktop-App gegen den lokalen Worker

`pnpm app:dev` (= `tauri dev`, Vite auf :1420) spricht im Entwicklungsbuild nie mit der Produktion, sondern mit `VITE_SYNC_API` (Vorgabe `http://localhost:8787`, WebSocket entsprechend). Dafür muss der Worker laufen (`pnpm --filter mitschrift-sync-server dev`) und in `.dev.vars` `ALLOW_LOCAL_ORIGINS=1` stehen – das erlaubt `http://localhost:1420`; `tauri://localhost` und `http://tauri.localhost` (gebaute App) sind ohnehin zugelassen. Anmeldecode: im Log von `wrangler dev`. Das Sitzungs-Token liegt im Schlüsselbund (Eintrag `mitschrift-sync-session` des Dienstes `dev.maltee.notes`), auf macOS in `~/Library/Application Support/dev.maltee.notes/secrets.json`.

## Täglicher Aufräum-Lauf (Cron)

`wrangler.toml` hat einen Cron Trigger (`0 3 * * *`, täglich 03:00 UTC); der Worker führt dann `scheduled` aus
(`src/retention.ts`). Er löscht Bereiche, deren Besitzer seit über 90 Tagen kein Abo mehr hat (samt Durable-Object-Speicher),
schickt 14 Tage vorher eine Warn-Mail (Resend; ohne `RESEND_API_KEY` nur ins Log) und räumt abgelaufene `verification`-,
`session`-, `pairing`-, `app_login`-, `device_grant`-, `space_invite`-, `ws_ticket`-, `rate_limit`- und alte `billing_event`-Zeilen weg.
Pro Lauf höchstens 8 Bereiche und 1000 Zeilen je Tabelle; ein zweiter Lauf findet nichts Neues. Das Log zeigt eine Zeile mit
Zahlen. Die Cron-Zeit gilt erst nach `wrangler deploy`; die Tabelle „Aufbewahrung und Löschen“ steht in `docs/sync-konzept.md`.

Lokal anstoßen: `wrangler dev --test-scheduled --port 8788`, dann `curl "http://localhost:8788/__scheduled?cron=0+3+*+*+*"`.
Neue Migration `0008_retention.sql` (Spalte `subscription.deletion_warned_for`) mit `db:migrate:remote` einspielen, bevor der Worker deployt wird.
Migration `0013_retention_warned_at.sql` ergänzt `subscription.deletion_warned_at`. Der Altbestand (schon gewarnt) bekommt den Zeitpunkt des Einspielens, damit auch er erst 14 Tage später gelöscht wird; ohne den Zeitpunkt würde er nie gelöscht.

## Schnittstelle

Anmeldung: Better Auth unter `/api/auth/*` (E-Mail-Code, Google/Apple/GitHub/Microsoft, Bearer-Token für Tauri),
`GET /api/auth-config` meldet die aktivierten Anbieter. Web nutzt das Cookie, die App `Authorization: Bearer …`.

Alles unten verlangt Anmeldung (401) und Mitgliedschaft im Bereich (403):

- `GET /api/spaces` – eigene Bereiche (`id`, `role`, `status`, `nameEnc`, `createdAt`), damit ein weiteres Gerät sie unter „In der Cloud“ anbieten kann. `nameEnc` ist der Vault-Name, mit dem Bereichs-Schlüssel verschlüsselt (JSON `{s: Bereich, n: Name}`, an den Bereich gebunden); der Server sieht keinen Namen.
- `PUT /api/spaces/:id/name` `{nameEnc}` (Besitzer) – Vault umbenannt.
- `POST /api/spaces` `{id?, wrappedKey?, nameEnc?}` – neuen Bereich anlegen (Aufrufer wird Besitzer; nur mit Abo, sonst 403 mit `code: 'subscription_required'`). Das Gerät wählt die ID und legt das für sich versiegelte Bereichs-Geheimnis Version 1 gleich mit ab.
- `GET /api/spaces/:id/me` – eigene Rolle und Status (`active|pending_key`), auch für Mitglieder, die auf ihren Schlüssel warten.
- `POST /api/spaces/:id/invites` `{role, encSecret, keyVersion}` (Besitzer, nur mit Abo) – Einladung, einmalig, 7 Tage; gespeichert werden nur der Token-Hash und das mit dem Bereichs-Schlüssel verschlüsselte Einladungs-Geheimnis.
- `POST /api/invites/accept` `{token, proof}` – Einladung einlösen (`proof` = HMAC(Einladungs-Geheimnis, öffentlicher Schlüssel)). Das Mitglied ist `pending_key` und hat keinen Zugriff, bis ein Besitzer-Gerät freigibt; Besitzer-Geräte bekommen `{t:'notice', kind:'members'}` über den WebSocket. Braucht eingerichtete Konto-Schlüssel (409).
- `GET /api/spaces/:id/members` – Mitglieder mit Status, öffentlichem Schlüssel, Nachweis und verschlüsseltem Einladungs-Geheimnis (zum Prüfen durch ein Besitzer-Gerät).
- `POST /api/spaces/:id/members/:userId/keys` `{keys: [{version, wrapped}]}` (Besitzer) – wartendes Mitglied freigeben: alle Versionen des Bereichs-Geheimnisses, versiegelt für dessen öffentlichen Schlüssel.
- `DELETE /api/spaces/:id/members/:userId` (Besitzer) – Mitglied entfernen: löscht Mitgliedschaft, Schlüssel und Tickets, schließt dessen WebSockets (4403), merkt eine Rotation vor.
- `POST /api/spaces/:id/rotate` `{version, keys: [{userId, wrapped}]}` (Besitzer) – neue Schlüssel-Version n+1 für alle aktiven Mitglieder; alle Geräte erhalten `{t:'notice', kind:'keys'}`.
- `GET /api/spaces/:id/keys` – eigene versiegelte Schlüssel (alle Versionen) und aktuelle Version. `PUT /api/spaces/:id/keys/me` `{version, wrapped}` – Altbestand: eigenes Geheimnis einmalig ablegen.
- `GET|PUT /api/account/keys` – Konto-Schlüssel abrufen/einmalig einrichten (`publicKey`, `encPrivateKey`, `wrappedAmkRecovery`, alles base64url); `PUT /api/account/keys/recovery` `{wrappedAmkRecovery}` – neuen Wiederherstellungsschlüssel (AMK neu verpackt). `GET /api/users/:id/public-key` – öffentlicher Schlüssel eines Mitglieds eines gemeinsamen Bereichs.
- `POST /api/spaces/:id/ticket` – Einmal-Ticket (60 s) für den WebSocket.
- `GET /api/spaces/:id/ws?ticket=…` – WebSocket (Hibernation API). Nachrichten sind JSON:
  `{t:'update', id, docId, data}` → `{t:'ack', id, seq}`; andere Clients bekommen `{t:'update', seq, docId, data}`.
  `{t:'aware', data}` (Cursor) wird nur weitergereicht. Betrachter dürfen keine `update` senden (`{t:'error'}`).
- `GET /api/spaces/:id/updates?since=N&limit=…` – Log seitenweise (`{updates, more}`), alle Rollen.
- `POST /api/spaces/:id/compact` `{docId, upToSeq, data}` (Bearbeiter+) – ersetzt ältere Zeilen eines Dokuments durch einen Schnappschuss.
- App-Anmeldung über den Browser (Tauri; PKCE, Ablauf in `src/appLogin.ts`): `POST /api/auth/app-login/start` `{challenge}` (ohne Anmeldung, je IP 10/10 Min) → `{requestId, expiresAt}` (3 Min, `APP_LOGIN_TTL_MS`); angemeldet im Browser: `GET /api/app-login/info?r=…` → Gerät (aus dem User-Agent) und Land (Cloudflare) der Anfrage für die Bestätigungsseite, ohne IP-Adresse; `POST /api/app-login/approve` `{requestId}` (Cookie; je Konto 10/10 Min; einmal) → `{code}`; `POST /api/auth/app-login/claim` `{requestId, code, verifier}` (je IP 20/10 Min; Better-Auth-Plugin) holt einmalig die Sitzung (`set-auth-token`); nach 5 Fehlversuchen verbrannt. Migrationen `0015_app_login.sql` (Tabelle) und `0016_app_login_info.sql` (Spalten `request_device`, `request_country`).
- Kopplung (QR, neues Gerät zeigt den Code; Abgleichscode 6 Ziffern): `POST /api/pairing` `{publicKey}` (ohne Anmeldung, je IP begrenzt) → `{requestId, pollSecret, expiresAt}` (2 Min, einmal); `GET /api/pairing/:id` mit Header `X-Poll-Secret` → `{status, approverKey?}`; angemeldet: `GET …/info`, `POST …/scan` `{approverKey}`, `POST …/approve` `{sealedAmk}` (nur das scannende Konto); `POST /api/auth/pairing/claim` `{requestId, pollSecret}` (Better-Auth-Plugin) holt einmalig Sitzung (Cookie bzw. `set-auth-token`) und den versiegelten Konto-Schlüssel ab.
- Entsperren ohne Wiederherstellungsschlüssel (`device_grant`, immer an das Konto der Sitzung gebunden, 2 Min, einmal; fremde Konten bekommen 404):
  - Anfrage eines gesperrten Geräts: `POST /api/unlock` `{publicKey}` → `{id, pollSecret, expiresAt}` (je Konto 6/10 Min, je IP 20/10 Min); `GET /api/unlock` – offene Anfragen des Kontos (`taken`: wird beantwortet); `POST /api/unlock/:id/respond` `{approverKey, commit}` (übernehmen, wer zuerst kommt, sonst 409; `commit` = H(pkA ‖ pkN ‖ nonceA)), `…/reveal` `{approverKey, nonce}` (erst nach dem Zufallswert des neuen Geräts), `…/release` `{approverKey}` (setzt die Prüfung zurück), `…/approve` `{deviceKey, approverKey, sealedAmk}` (erst nach dem Aufdecken), `…/reject`; das neue Gerät nennt seinen Zufallswert mit `POST …/nonce` `{nonce}` + `X-Poll-Secret` (nur nach einer Verpflichtung, einmal); `POST …/claim` mit Header `X-Poll-Secret` holt den versiegelten Konto-Schlüssel einmal ab (Sitzung desselben Kontos nötig).
  - QR-Angebot eines entsperrten Geräts: `POST /api/unlock/offers` `{approverKey}` (je Konto 10/10 Min); `GET /api/unlock/:id` – Stand und das beigetretene Gerät; neues Gerät **ohne Anmeldung**: `POST /api/unlock/:id/join` `{publicKey, mac}` (`mac` = HMAC(Geheimnis aus dem QR-Code, Angebot ‖ Schlüssel), das zeigende Gerät prüft ihn; je IP 20/10 Min, nur einmal) → `{pollSecret, approverKey, expiresAt}`; `POST /api/auth/pairing/claim-offer` `{offerId, pollSecret}` (Better-Auth-Plugin) holt einmalig Sitzung und versiegelten Konto-Schlüssel.
  - Stand fürs neue Gerät: `GET /api/unlock/:id/poll` mit `X-Poll-Secret` → `{status: pending|approved|rejected|expired, approverKey?, approverCommit?, approverNonce?}`.
- Nutzer-Kanal: `POST /api/user/ticket` → Einmal-Ticket (60 s); `GET /api/user/ws?ticket=…` – WebSocket zum Durable Object `UserDO` des Kontos (EU-Jurisdiktion, Hibernation). Hinweise: `{t:'unlock', op:'request'|'joined'|'resolved', id}`, ohne Geheimnisse. Schlägt `jurisdiction('eu')` fehl, wirft der Worker (nie stillschweigend ein Namespace außerhalb der EU); nur mit `ALLOW_LOCAL_ORIGINS=1` (lokale Entwicklung, workerd kennt keine Jurisdiktionen) gilt der normale Namespace.
- Passkey-Anmeldung (Plugin `@better-auth/passkey`, nur Web; Tabelle `passkey`, Migration `0014_passkey.sql` **vor dem Deploy anwenden**): `GET /api/auth/passkey/generate-authenticate-options` und `POST …/verify-authentication` (ohne Sitzung, je IP 30 bzw. 20 / 10 Min, siehe `passkeyLimit.ts`) liefern bei Erfolg die Sitzung (Cookie); mit Sitzung: `GET …/generate-register-options`, `POST …/verify-registration` (frische Sitzung nötig), `GET …/list-user-passkeys`, `POST …/update-passkey`, `POST …/delete-passkey` `{id}` (nur eigene). rpID = Hostname von `BETTER_AUTH_URL` (Produktion `notes.maltee.dev`, lokal `localhost`), erlaubter Ursprung genau `BETTER_AUTH_URL`; `*.localhost`-Ursprünge passen lokal nicht zur rpID. Immer mit Gerätesperre (`userVerification: required`). Nicht zu verwechseln mit den Entsperr-Passkeys:
- Passkeys zum Entsperren (WebAuthn PRF, nur eigene Zeilen): `GET /api/passkeys` → `{passkeys: [{credentialId, salt, wrappedAmk, label, createdAt}]}`; `POST /api/passkeys` `{credentialId, salt, wrappedAmk, label}` (höchstens 10, 409 bei doppelt); `DELETE /api/passkeys/:credentialId`.
- Teilen je Notiz oder Ordner (Besitzer = Konto, Migration `0011_share_owner.sql`, wird mit dem Deploy eingespielt, nicht vorher; migriert alte Freigaben. **Migration 0011 und Worker direkt nacheinander ausrollen:** der alte Worker kann dazwischen keine Freigabe anlegen, weil `owner_id` jetzt `NOT NULL` ist): `POST /api/shares` `{id, kind: 'note'|'folder', access?, writeHash?, titleEnc?}` (nur mit Abo, 403 `subscription_required`); `PUT /api/shares/:id/access` `{access: 'invited'|'link_read'|'link_edit', writeHash?}`, `PUT …/title` `{titleEnc}`, `DELETE /api/shares/:id` (Besitzer; sperrt sofort, 410). Personen: `POST /api/shares/lookup` `{email}` (Besitzer mit Abo, je Konto 10 je 10 Min; liefert `{exists, publicKey?}`), `GET|POST /api/shares/:id/members` (Einladung `{email, role, sealedKey?, keyVersion?}` – mit `sealedKey` ist `keyVersion` Pflicht, bei Abweichung 409 `rotated`; Antwort `{email, status}`; je Konto 30 je Stunde; ohne Konto bleibt sie `pending`; bei der ersten Einladung schickt der Server eine Mail **ohne Inhalt und Schlüssel** über `Mailer.sendShareInvite`; im Dev-Modus nur ins Log), `PUT …/members/:email/key` (Besitzer-Gerät versiegelt für eine wartende Person), `PUT …/members/:email/role`, `DELETE …/members/:email` (merkt Rotation vor), `POST …/rotate` `{version, writeHash?, keys: [{email, sealedKey}], titleEnc?}` (neuer Schlüssel; leert den Raum; alte Links 410). Eingeladene: `GET /api/shares/shared-with-me`, `GET /api/shares/:id/mine`. Zugang: `POST /api/shares/:id/ticket` `{writeSecret?, relay?, member?, keyVersion?}` – `access = invited` ohne Mitgliedschaft: 403 `invite_only`; Mitglied mit alter Schlüssel-Version: 409 `rotated`. Der Raum (`ShareDO`) kennt Besitzer und Art; ein Ordner-Raum nimmt mehrere Dokumente (Verzeichnis `s`, je Notiz `n:<id>`) an.
- Abo (siehe unten): `GET /api/billing` → `{plan, status, active, provider, currentPeriodEnd, cancelAtPeriodEnd, endedAt, checkoutAvailable, portalAvailable}`; `POST /api/billing/checkout` `{plan: 'monthly'|'yearly'}` und `POST /api/billing/portal` → `{url}` (501 `no_provider`, solange `POLAR_ACCESS_TOKEN` fehlt und es nur `beta` gibt; Checkout 409 `already_subscribed`, Portal 404 `no_customer`); `POST /api/billing/webhook/:provider` (ohne Anmeldung, Signatur prüft der Anbieter; Anbieter ohne Webhooks oder unbekannte: 404).
- Pausierte Bereiche (Abo des Besitzers abgelaufen): `{t:'update'}` wird mit `{t:'error', id, code:'paused', message}` abgelehnt, `POST …/compact` mit 402; beim Verbinden kommt `{t:'notice', kind:'paused'}`. Lesen (`updates`, WebSocket-Empfang), Präsenz und Beitreten bleiben möglich.
- `DELETE /api/account` – Konto löschen: Abo beim Anbieter beenden (`BillingProvider.cancelSubscription`, Beta: nichts; Fehler brechen ab), Daten der eigenen Bereiche im Durable Object, alle D1-Zeilen des Kontos (siehe `deleteAccountData`), Austragen aus fremden Bereichen (Rotation vorgemerkt).
- `GET /api/account/overview` – alle Bereiche des Kontos mit Rolle, Besitzer, Mitgliedern und (nur eigene) `usage {bytes, rows}` aus dem Durable Object, dazu `totalBytes`. `GET /api/account/deletion-preview` – eigene Bereiche mit den anderen Mitgliedern und Zahl der fremden Mitgliedschaften.
- `PUT /api/spaces/:id/members/:userId/role` `{role: 'editor'|'viewer'}` (Besitzer) – Rolle ändern, gilt sofort für offene Verbindungen. `POST /api/spaces/:id/leave` (Mitglied, nicht Besitzer) – Bereich verlassen, Rotation vorgemerkt. `DELETE /api/spaces/:id` (Besitzer) – Bereich löschen (Durable-Object-Speicher, dann D1-Zeilen) und in `space_gone` vermerken: Ein gelöschter Bereich antwortet danach mit **410** (`code: 'space_gone'`) statt 403; der Client schaltet den Sync dieses Vaults lokal ab („nicht mehr synchronisiert“), die Notizen bleiben. Die Vermerke räumt der tägliche Lauf nach einem Jahr ab.

Sync ist je Vault: ein Bereich je synchronisiertem Vault, nur das eigene Konto (Einladungen und Mitglieder bleiben im Server, die App zeigt sie vorerst nicht). Migration `0010_vault_sync.sql` (`space.name_enc`, `space_gone`) wird mit dem Deploy eingespielt, nicht vorher.
- E-Mail-Adresse ändern in zwei Schritten (`changeEmail.verifyCurrentEmail`, `auth.ts`): zuerst Code an die **aktuelle** Adresse über `POST /api/auth/email-otp/send-verification-otp` `{email, type: 'email-verification'}`, dann `POST /api/auth/email-otp/request-email-change` `{newEmail}` mit diesem Code als `otp` (Code an die neue Adresse), und `…/change-email` `{newEmail, otp}`. Ohne den ersten Schritt könnte eine gestohlene Sitzung das Konto umbinden. Mengenbegrenzung wie beim Anmelden (`otpLimit.ts`); Name: `POST /api/auth/update-user`.

Neue Durable-Object-Klasse `UserDO` (Binding `USER_CHANNEL`, Migrations-Tag `v2` in `wrangler.toml`); bei einem Deploy mit ausrollen. Neue Migrationen `0005_unlock.sql` (`device_grant`, `passkey_wrap`) und `0006_unlock_commit.sql` (Spalten für Commit-Reveal und Nachweis).

Das Durable Object ist nur über den Worker erreichbar; der Worker setzt die Rolle (`x-space-role`), dem Client wird nie vertraut.
`data` ist Base64 von AES-GCM-Chiffretext (2 Byte Schlüssel-Version vorn); `docId` ein HMAC, keine Notiz-ID. Der Server sieht Bereichs-Schlüssel, Konto-Schlüssel und Einladungs-Geheimnisse nur verpackt bzw. verschlüsselt (Sealed Box für öffentliche Schlüssel, siehe `docs/sync-konzept.md`); der Einladungslink (`#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>`) enthält keinen Bereichs-Schlüssel. Limits siehe `src/store.ts`.

## Tests

```sh
pnpm test                                   # im Projektstamm: Krypto/Schlüssel, Speicher/Protokoll, Rollen/Einladungen/Schlüssel/Tickets (SQLite), Sync-Engine
pnpm --filter mitschrift-sync-server smoke  # Rauchtest gegen echtes `wrangler dev` (Port 8788, eigene lokale D1, räumt auf)
```

## Deploy

`pnpm --filter mitschrift-sync-server deploy` veröffentlicht den Worker (siehe oben).

**Vor dem Deploy** müssen die Migrationen 0013 bis 0016 eingespielt sein (`pnpm --filter mitschrift-sync-server db:migrate:remote`), weil der neue Worker die Spalten und Tabellen braucht:
`0013` (`subscription.deletion_warned_at`, mit Altbestand-Befüllung), `0014` (Tabelle `passkey` für die Anmeldung), `0015` (Tabelle `app_login`), `0016` (Gerät und Land der App-Anmeldung). Die Passkey-Anmeldung braucht außerdem die Website-Adresse `BETTER_AUTH_URL` in der Produktion (`notes.maltee.dev`).


## Abo und Beta-Zugang (Phase 4)

Migration `0007_billing.sql` (`subscription`, `billing_event`). **Vor dem Deploy der neuen Version in der Produktion
einspielen (`db:migrate:remote`) und den vorhandenen Konten Beta-Zugang geben, sonst sind deren Bereiche pausiert.**

Beta-Zugang vergeben oder entziehen (schreibt in `subscription`, das Konto muss schon einmal angemeldet gewesen sein):

```sh
pnpm --filter mitschrift-sync-server grant name@example.com                  # lokal vergeben
pnpm --filter mitschrift-sync-server grant name@example.com --remote         # Produktion vergeben
pnpm --filter mitschrift-sync-server grant name@example.com --revoke [--remote]
pnpm --filter mitschrift-sync-server grant --list [--remote]
```

Ohne das Skript, direkt mit Wrangler (`--remote` weglassen für lokal):

```sh
cd server && pnpm exec wrangler d1 execute DB --remote --command "INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at) SELECT id, 'beta', 'beta', 'active', 0, strftime('%s','now')*1000 FROM \"user\" WHERE lower(email) = lower('name@example.com') ON CONFLICT (user_id) DO UPDATE SET provider='beta', plan='beta', status='active', current_period_end=NULL, cancel_at_period_end=0, ended_at=NULL, updated_at=excluded.updated_at"
```

Regeln: Wer aktiv/in der Testzeit ist oder gekündigt hat, aber noch in der bezahlten Laufzeit steht (`current_period_end`),
darf Bereiche anlegen und einladen. Ohne Abo darf man weiter in eingeladenen Bereichen mitarbeiten und per Link beitreten.
Endet das Abo des Besitzers, ist sein Bereich für alle nur noch lesbar; die Prüfung wird je Bereich 60 s im Durable
Object zwischengespeichert (`BILLING_CACHE_MS` nur für den Rauchtest), das Aufheben dauert also bis zu einer Minute.

### Polar einrichten (Zahlungsanbieter, Merchant of Record)

Polar ist aktiv, sobald `POLAR_ACCESS_TOKEN` gesetzt ist; ohne Token bleibt alles beim Beta-Zugang (Checkout 501). Beta-Zugänge laufen daneben weiter.
Code: `src/billing/polar.ts` (nur `fetch` und WebCrypto, kein SDK). API-Version `2026-10` (die neueste, für die Polar das Schema veröffentlicht) ist im Code (`POLAR_API_VERSION`, Kopf `Polar-Version`) und im Webhook-Endpunkt festgenagelt.

**Im Polar-Dashboard** (Sandbox: sandbox.polar.sh, Produktion: polar.sh):
1. Produkte für Monat (3 €) und Jahr (30 €) als Abo anlegen; ihre IDs stehen in `wrangler.toml` (`POLAR_PRODUCT_MONTHLY`, `POLAR_PRODUCT_YEARLY`).
2. Organisation-Zugriffstoken (Settings → Developers) mit den Rechten `checkouts:write`, `customer_sessions:write`, `subscriptions:write` anlegen.
3. Webhook-Endpunkt (Settings → Webhooks): URL `https://notes.maltee.dev/api/billing/webhook/polar`, Format **Raw**, API-Version **2026-10**, Ereignisse:
   `subscription.created`, `subscription.updated`, `subscription.active`, `subscription.canceled`, `subscription.uncanceled`, `subscription.past_due`, `subscription.revoked`, `subscription.cycled`, `subscription.paused`, `subscription.resumed`.
   Das angezeigte Geheimnis (`whsec_…`) wird unverändert gespeichert, ohne eigene Kodierung (der Code probiert die Standard-Webhooks-Form und die ältere Form).
4. Kundenportal in Polar aktivieren (für „Abo verwalten“).

**Geheimnisse setzen** (Produktion):

```sh
cd server
pnpm exec wrangler secret put POLAR_ACCESS_TOKEN
pnpm exec wrangler secret put POLAR_WEBHOOK_SECRET
```

Lokal stehen sie in `server/.dev.vars` (siehe `.dev.vars.example`).

**Sandbox oder Produktion wechseln:** Token, Webhook-Geheimnis, Produkt-IDs und `POLAR_SERVER` gehören immer zur selben Umgebung. Zum Wechsel in `wrangler.toml` `POLAR_SERVER` (`sandbox` oder `production`) und die beiden Produkt-IDs ändern, beide Secrets neu setzen, deployen. In der Sandbox gibt es einen eigenen Webhook-Endpunkt mit eigenem Geheimnis.

**Ablauf:** Checkout legt mit `external_customer_id` = Konto-ID und der E-Mail des Kontos eine Sitzung an und leitet nach der Zahlung auf `BETTER_AUTH_URL/?abo=ok`. Die App fragt dann bis zu 30 s `GET /api/billing` ab, bis der Webhook das Abo freigeschaltet hat. Webhook-Ereignisse werden nach Status gedeutet (`active`/`trialing` aktiv; `past_due`/`paused` nicht berechtigt, als `past_due` gespeichert; `cancel_at_period_end` = gekündigt, aktiv bis Laufzeitende; `revoked`/`ended_at`/`canceled`/`unpaid` beendet; `incomplete*` ignoriert). Konto per `external_id` zugeordnet, Plan per Produkt-ID; unbekannte Konten und Produkte werden mit 200 quittiert und ignoriert. Konto löschen widerruft das Polar-Abo sofort (`DELETE /v1/subscriptions/{id}`). Mehrwertsteuer und Rechnungen übernimmt Polar als Verkäufer.

### Einen weiteren Zahlungsanbieter ergänzen

1. `src/billing/<anbieter>.ts` mit `BillingProvider` (`src/billing/provider.ts`): `createCheckout` (Checkout-Link mit der Konto-ID als Referenz), `portalUrl`, `verifyWebhook` (Signatur prüfen, bei Fehler `HttpError` werfen, sonst ein `NormalizedEvent` liefern oder `null` für unwichtige Ereignisse); `checkoutAvailable` und `acceptsWebhooks` auf `true`.
2. In `getProvider`/`activeProvider` (`src/billing/provider.ts`) eintragen; Secrets per `wrangler secret put`.
3. Der Webhook `POST /api/billing/webhook/<anbieter>` ruft `applyEvent` auf (`src/billing/events.ts`): idempotent über die Ereignis-ID, ältere Ereignisse (`occurredAt`) überschreiben keine neueren. Ereignisse: `created`, `updated`, `canceled` (läuft bis `currentPeriodEnd`), `ended` (setzt `ended_at`).
4. Bestehende Beta-Konten bleiben aktiv, bis sie per `--revoke` oder ein Anbieter-Ereignis geändert werden.

## Teilen: Sicherheit (Migration `0012_share_security.sql`)

- Tabelle `share_gone`: Grabsteine beendeter Freigaben (widerrufen, mit Konto oder Bereich gelöscht, vom Aufräum-Lauf entfernt). Die ID wird nie wieder vergeben (`POST /api/shares` liefert 409), Besucher und Mitglieder bekommen 410 statt 404. Die Zeilen enthalten nur die Zufalls-ID und einen Zeitpunkt und werden nicht aufgeräumt. Mit dem Deploy einspielen (nach 0011).
- Tickets (60 s) tragen Schlüssel-Version, Zugriffsart, Art (Besitzer, Mitglied, Link), Konto und den Anfang des Schreib-Nachweises. `/updates` und `/ws` prüfen das gegen die aktuelle Zeile (sonst 401, das Gerät holt ein neues Ticket); Mitglieder werden frisch gelesen. Tickets sind nicht einmalig (das Gerät nutzt eines für Abruf und WebSocket), aber eng gebunden.
- Solange `needs_rotation` gesetzt ist (Person mit Schlüssel entfernt, Wechsel von Link zu „nur Eingeladene“, Konto eines Mitglieds gelöscht), bekommt nur der Besitzer Tickets (409 `rotated`) und es wird nichts mit dem alten Schlüssel versiegelt.
- Offene WebSockets: Person entfernt → `kick` (mit Schlüssel: alle außer dem Besitzer), Rolle geändert → `setRole`, Zugriffsart geändert → `kickGuests`.
- Konten gelten für Teilen erst mit bestätigter E-Mail-Adresse (`emailVerified`); Anmeldecode, Google, Apple (mit `email_verified`) und GitHub (bestätigte Adresse) setzen das. Ein Anbieter ohne bestätigte Adresse (z. B. Microsoft ohne `email_verified`) kann nicht teilen oder eingeladen werden.
- Einladungsmails: je Freigabe und Empfänger 1/Tag, je Empfänger 3/Tag, global 500/Tag (Zähler in `rate_limit`, nur Hashes); Absendername ohne Links/Adressen/Zeilenumbrüche, höchstens 40 Zeichen.
- Aufräum-Lauf (`retention.ts`): Freigaben, deren Besitzer seit mehr als 90 Tagen kein Abo hat, werden gelöscht (höchstens 8 je Lauf); die Warn-Mail geht auch an Besitzer, die nur Freigaben haben.
