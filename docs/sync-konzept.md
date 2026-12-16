# Mitschrift Sync – Konzept

Stand: Dezember 2026. Entwurf; Sync-Prototyp und Accounts (Phase 1) sind gebaut. Preise und Free-Tier-Grenzen der Anbieter stammen aus
allgemeinem Wissen und müssen vor dem Start gegengeprüft werden.

## Ziel

- Notizen online speichern, zwischen Geräten syncen, mit anderen teilen und gemeinsam bearbeiten.
- **Ende-zu-Ende-verschlüsselt**: Der Server sieht nur verschlüsselte Bytes, nie Titel oder Inhalte.
- **Local-first bleibt**: IndexedDB/Ordner bleibt die Wahrheit auf dem Gerät, Sync ist eine Schicht darüber.
  Ohne Abo ändert sich für niemanden etwas.
- Laufende Kosten am Anfang ≈ 0 €, später so wenig wie möglich pro Nutzer.

## Ausgangslage im Code

- Web-App statisch auf GitHub Pages (`notes.maltee.dev`), Desktop per Tauri (Origin `tauri://…`).
- Speicher-Grenze `StorageAdapter` (`src/storage/types.ts`): `idbAdapter` und `vault/folderAdapter`.
- Inhalt einer Notiz = Tiptap-JSON als String. Echtzeit-Zusammenarbeit braucht dafür ein CRDT → **Yjs**
  (Tiptap hat `@tiptap/extension-collaboration` + Cursor-Extension fertig).
- Es gibt schon Konflikt-UI für Ordner-Sync (`NoteConflict`) und einen Merge (`mergeAll`) – mit Yjs entfallen
  Konflikte bei Inhalten weitgehend.
- Größenordnung: bis ~20 000 Notizen pro Nutzer müssen funktionieren (siehe Hotfix 0.6.1).

## Architektur auf einen Blick

```
 Web (GitHub Pages) ─┐                         ┌─ D1 (SQLite): Nutzer, Sessions, Abos, Bereiche, Mitglieder
 Desktop (Tauri)  ───┼─ HTTPS/WebSocket ─ Worker ┤
 Handy (PWA)      ───┘   notes.maltee.dev/api/*  ├─ Durable Object je Bereich: Änderungs-Log, Live-Relay (WebSocket)
                                                 └─ R2: verschlüsselte Dateien/Bilder, Snapshots
                         Webhook ◄── Zahlungsanbieter (Merchant of Record)
```

**Domain:** Die API läuft unter derselben Domain wie die App, `notes.maltee.dev/api/*`. Die Domain ist schon ein
Cloudflare-CNAME auf GitHub Pages; eine Worker-Route auf `/api/*` fängt nur diese Pfade ab, alles andere geht
weiter an Pages. Voraussetzung: Der DNS-Eintrag ist **proxied** (orange Wolke) und SSL steht auf „Full“.
Vorteil: gleicher Origin → kein CORS, Cookies sind First-Party.

**Alles auf Cloudflare** (Workers + D1 + Durable Objects + R2). Vercel passt schlechter: keine dauerhaften
WebSockets, Serverless-Funktionen pro Aufruf, Speicher nur über Drittanbieter. Cloudflare hat alles in einem
Konto, keine Egress-Kosten bei R2 und Durable Objects mit WebSocket-Hibernation (Verbindungen kosten im Leerlauf
nichts). EU-Datenhaltung lässt sich für Durable Objects und R2 per „jurisdiction: eu“ erzwingen.

Grobe Kosten (gegenprüfen):

| Phase | Was | Kosten |
|---|---|---|
| Entwicklung / Beta | Workers Free, D1 Free (5 GB), R2 Free (10 GB), Durable Objects (SQLite) Free | 0 € |
| Ab den ersten zahlenden Nutzern | Workers Paid (enthält großzügige Kontingente) | ~5 $/Monat |
| Danach | wächst fast nur mit R2-Speicher (Bilder/Dateien) | Cent-Beträge je Nutzer |

Ein Abo von 2–3 €/Monat deckt das bei Weitem; der größte Kostenblock sind die Gebühren des Zahlungsanbieters.

## 1. Accounts & Login

**Bibliothek: [Better Auth](https://better-auth.com)** im Worker, Daten in D1. Läuft auf Workers, kann alles
Nötige als Plugin und gehört uns (kein Auth-SaaS mit Nutzerlimit).

| Weg | Umsetzung |
|---|---|
| E-Mail | Magic Link **und** 6-stelliger Code (Code ist besser in der Desktop-App und auf dem Handy). Kein Passwort. |
| SSO | Google, Apple, Microsoft, GitHub per OAuth. Apple ist Pflicht, falls es je eine iOS-App im App Store gibt. |
| Passkeys | Better-Auth-Plugin; schnellster Login, und über die PRF-Erweiterung zugleich Schlüssel-Entsperrung (s. u.). |
| QR-Login | Eigener kleiner Ablauf, siehe unten. |
| E-Mail-Versand | Resend oder Cloudflare Email (Free-Kontingent reicht lange). |

**Tauri:** Cookies funktionieren vom `tauri://`-Origin aus nicht zuverlässig → Bearer-Token (Better-Auth-Plugin
`bearer`), Token im Keychain des Systems. OAuth öffnet den System-Browser und kommt per Deep Link
`mitschrift://auth?...` zurück (Tauri-Plugin `deep-link`).

**Web:** Cookie auf `notes.maltee.dev` (gleicher Origin wie die API), `SameSite=Lax`, `HttpOnly`, `Secure`.

### QR-Login („Gerät koppeln“)

Wie bei WhatsApp/Signal Web – und das Schöne: Derselbe Ablauf überträgt gleich den Verschlüsselungsschlüssel,
neue Geräte brauchen also weder Passwort noch Wiederherstellungsschlüssel.

1. Neues Gerät erzeugt ein Einmal-Schlüsselpaar (X25519) und fragt beim Server eine Kopplungs-Anfrage an
   (`requestId`, 2 Min gültig). QR = `https://notes.maltee.dev/koppeln#r=<requestId>&pk=<publicKey>`.
2. Angemeldetes Handy scannt (Kamera-App öffnet die URL, oder Scanner in der App per `BarcodeDetector`).
   Zeigt: „Mac in Berlin, Chrome – anmelden?“ plus 2 Ziffern zum Abgleich gegen Phishing.
3. Handy bestätigt → Server stellt dem neuen Gerät eine Session aus; das Handy verschlüsselt den Konto-Schlüssel
   mit `pk` und legt ihn an der Anfrage ab. Neues Gerät holt beides per WebSocket/Polling ab.
4. Der Teil nach `#` geht nie an den Server – der Server sieht `pk` nur, weil das Gerät ihn bei der Anfrage mitschickt;
   der Konto-Schlüssel selbst bleibt für ihn unlesbar.

## 2. Verschlüsselung (E2E)

Kernfrage bei E2E + SSO/Magic Link: Es gibt kein Passwort, aus dem sich ein Schlüssel ableiten lässt. Lösung wie
bei 1Password/Proton:

- **Konto-Schlüssel**: zufällig, beim ersten Einrichten auf dem Gerät erzeugt. Dazu ein X25519-Schlüsselpaar
  für das Teilen.
- Der Server speichert den Konto-Schlüssel nur **verpackt** (verschlüsselt) – einmal je Wiederherstellungsweg.

### Wiederherstellung, wenn alle Geräte weg sind

Der Server kann ohne Hilfe des Nutzers nichts entschlüsseln. Deshalb braucht jedes Konto mindestens einen Weg,
der den Verlust aller Geräte überlebt:

| Weg | Überlebt Geräteverlust, weil … | Aufwand für Nutzer | Einschätzung |
|---|---|---|---|
| **Passkey mit PRF** | Passkeys liegen synchronisiert in iCloud-Schlüsselbund / Google-Passwortmanager / 1Password. Neues iPhone + Apple-Konto → Passkey ist wieder da → Schlüssel wird entsperrt. | fast keiner (Face ID) | **Standard**, wo unterstützt (Safari/Chrome mit synchronisierten Passkeys). Windows Hello und Hardware-Keys können PRF teils nicht – dann Fallback. |
| **Wiederherstellungsschlüssel** | ausgedruckt oder im Passwortmanager | einmal sichern | **Pflicht für alle**, immer zusätzlich. Als „Notfall-PDF“ mit QR-Code. |
| Passphrase (Master-Passwort) | im Kopf | merken, vergessen = weg | optional, für wer das will (Argon2id). |
| Vertrauensperson | ein Kontakt (z. B. Mitschüler, Eltern) hält einen verschlüsselten Teil; Freigabe erst nach Wartezeit (z. B. 3 Tage) mit Benachrichtigung | gering | später; nett für Schüler, aber mehr Bau-Aufwand. |
| Server-Hinterlegung | Server hält den Schlüssel | keiner | **nicht** – hebt E2E auf. |

Zusätzlich gilt automatisch:
- **Geteilte Bereiche gehen nicht verloren**: Andere Mitglieder haben den Bereichs-Schlüssel noch und können
  das neue Konto-Schlüsselpaar einfach neu einladen.
- **Lokale Kopien bleiben**: Wer die Daten noch auf einem Gerät oder als Backup hat, lädt sie einfach neu hoch.

**Ablauf beim Einrichten:**
1. Passkey anlegen (wenn PRF klappt) → Schlüssel ist damit gesichert.
2. Wiederherstellungsschlüssel anzeigen, „Ich habe ihn gesichert“ erst nach Download/Abtippen eines Teils.
3. Hinweis in der Konto-Seite, solange nur ein Gerät und kein Passkey eingerichtet ist.
4. Wer alles verliert, verliert die Cloud-Daten – das sagt die Oberfläche ehrlich, und bietet dann einen
   Neuanfang mit demselben Konto (Abo bleibt) an.

Neue Geräte im Normalfall: QR-Kopplung von einem vorhandenen Gerät.

**Bereiche (Spaces)**: Jede geteilte Einheit hat einen eigenen symmetrischen Bereichs-Schlüssel. Der persönliche
Bereich ist einer davon. Teilen = Bereichs-Schlüssel mit dem Public Key des Eingeladenen verpacken.
Entfernen eines Mitglieds = Schlüssel rotieren (neue Daten nur noch mit neuem Schlüssel).

**Link-Freigabe** (lesen/bearbeiten ohne Account): Schlüssel steckt im URL-Fragment
`notes.maltee.dev/s/<id>#k=<key>`, Server bekommt ihn nie. Widerrufbar über die `id`.

**Krypto-Bausteine**: WebCrypto reicht (AES-256-GCM, X25519, HKDF, PBKDF2/Argon2 per WASM für Passphrasen).
Kein eigenes Protokoll erfinden; Ablauf vor dem Launch von jemand Zweitem prüfen lassen.

**Was der Server trotzdem sieht** (offen kommunizieren): E-Mail, welche Bereiche es gibt und wer drin ist,
Anzahl und Größe der verschlüsselten Objekte, Zeitpunkte. Keine Titel, Tags, Inhalte, Dateinamen.

**Folgen von E2E**: Suche, Graph, Lernplan usw. laufen ohnehin schon lokal – passt. Server-Features wie
„Notiz per E-Mail an …“ oder serverseitige KI gehen nicht ohne Weiteres.

## 3. Sync-Engine

- **Je Notiz ein Y.Doc**: Inhalt (Tiptap) + Metadaten (Titel, Tags, Ordner, Eltern, Props, Stern) als Y.Map.
- **Je Bereich ein Index-Doc** für Kleinkram: Tags, Eigenschaften, Snippets, Glossar, Termine, Lernstände
  (Lernstände ggf. getrennt, weil sehr häufig geschrieben).
- Lokal: IndexedDB speichert weiter die fertige `Note` (alle Ansichten bleiben unverändert) **plus** den
  Y.Doc-Zustand. Der neue `syncAdapter` umhüllt `idbAdapter`: schreibt lokal sofort, erzeugt Yjs-Updates,
  legt sie in eine Ausgangs-Warteschlange.
- **Server = dummer Speicher für verschlüsselte Updates.** Durable Object je Bereich führt ein fortlaufendes
  Log `(seq, docId, encryptedUpdate)`. Client fragt „alles seit seq N“ → effizient auch bei 20 000 Notizen.
- **Live**: offene Notiz verbindet per WebSocket mit dem Bereichs-DO, Updates + Cursor (Awareness) werden
  verschlüsselt weitergereicht. Präsenz („Anna bearbeitet gerade“) gleich mit.
- **Verdichten**: Wird das Log einer Notiz lang, schreibt ein Client einen verschlüsselten Snapshot und der Server
  verwirft ältere Updates. Server kann das nicht selbst (sieht nichts).
- **Dateien/Bilder**: clientseitig verschlüsselt nach R2 (Upload per vorab signierter URL), Inhalts-Hash als ID →
  dieselbe Datei nur einmal.
- **Versionsverlauf** bleibt lokal wie heute; später zusätzlich aus Snapshots.
- **Ordner-Speicher**: Phase 1 nur Browser-/App-Speicher. Ordner-Vaults später (dort syncen viele schon per
  iCloud/Dropbox).
- Migration: Beim Aktivieren werden vorhandene Notizen einmalig in Y.Docs umgewandelt und hochgeladen.

> **Prototyp (Stand der Umsetzung):** Ein Index-Y.Doc je Bereich (`notes`: Map je Notiz mit Metadaten, Tags noch nicht),
> ein Y.Doc je Notiz (Feld `default`, lazy). Dokument-ID für den Server = HMAC des Schlüssels `index`/`n:<Notiz-ID>`;
> der Klartext-Schlüssel steckt verschlüsselt in der Nachricht. Schlüssel: 32 Byte im Einladungslink, per HKDF in
> AES-GCM- und HMAC-Schlüssel getrennt. Seeding nur für Notizen, die der Index noch nicht kennt (nach dem ersten
> Abgleich) – so entsteht beim Beitreten kein doppelter Inhalt. Code: `src/sync/`, `server/`.

## 4. Bezahlung & Abo

**Merchant of Record statt Stripe direkt.** Als Einzelperson in Deutschland ist der Händler sonst selbst für
EU-Umsatzsteuer (OSS), Rechnungen und Widerrufsrecht zuständig. Ein MoR verkauft im eigenen Namen und erledigt das.

| Anbieter | Gebühr (ca., prüfen) | Anmerkung |
|---|---|---|
| **Polar** | ~4–5 % + Fix | Entwicklerfreundlich, Open Source, gute API/Webhooks – **Empfehlung zum Start** |
| Paddle | ~5 % + 0,50 $ | Etabliert, Kundenportal, etwas mehr Prüfung beim Onboarding |
| Lemon Squeezy | ~5 % + 0,50 $ | gehört zu Stripe, Zukunft unklar |
| Stripe direkt | ~1,5–2,9 % | billiger, aber Steuern/Rechnungen selbst |

**Entschieden:** Anbieter erst später (Polar, Paddle, Stripe oder anderer). Deshalb im Worker eine kleine
Schnittstelle `BillingProvider` (Checkout-Link, Webhook prüfen, Kundenportal-Link) – der Rest kennt nur
`subscriptions` in D1.

Ablauf: App → Checkout-Link des Anbieters (mit Konto-ID) → Webhook an den Worker → D1 `subscriptions`
(Status, Plan, Laufzeitende) → Worker prüft das bei jedem Sync. Kündigen/Zahlungsart ändern übers
Kundenportal des Anbieters.

**Pläne (entschieden):** Es gibt keinen kostenlosen Sync.

| Wer | Darf |
|---|---|
| Ohne Konto / ohne Abo | alles lokal wie heute |
| Mit Konto, ohne Abo | in Bereiche, zu denen man eingeladen wurde, **mitarbeiten** (lesen und bearbeiten, je nach Rolle), Link-Freigaben öffnen. Eigene Notizen syncen nicht. |
| Mit Abo (~2,50 €/Monat oder ~24 €/Jahr, Preis offen) | eigene Notizen zwischen Geräten syncen, Bereiche anlegen und **teilen**, Link-Freigaben erstellen, z. B. 10 GB Dateien |
| Später: Team | pro Person, gemeinsame Verwaltung |

Speicher und Kosten eines geteilten Bereichs zählen beim Besitzer (der zahlt). Mitarbeiter ohne Abo
brauchen trotzdem ein Konto (für Schlüsselpaar und Rolle) – Anmeldung per E-Mail-Code oder SSO reicht.

Abo endet → nichts wird gelöscht: Sync pausiert, lokale Daten bleiben, Cloud-Daten noch 90 Tage abrufbar.

**Lizenz-Hinweis:** Das Repo ist CC-BY-NC-4.0. Als Rechteinhaber darfst du selbst verkaufen; Fremd-Beiträge
(falls es welche gibt) prüfen, und für den Server-Code eine eigene Lizenz überlegen.

## 5. Account-Verwaltung (Einstellungen → „Konto“)

- Profil: Name, E-Mail ändern, Avatar.
- Anmeldewege: verknüpfte SSO-Konten, Passkeys hinzufügen/entfernen.
- **Geräte**: Liste aller Sessions („MacBook, zuletzt aktiv vor 2 Min“), einzeln abmelden, „Neues Gerät koppeln“ (QR).
- Sicherheit: Wiederherstellungsschlüssel neu erzeugen, Passphrase setzen.
- Abo: Plan, nächste Zahlung, Rechnungen → Kundenportal.
- Bereiche: eigene/geteilte Bereiche, Mitglieder, Rollen (Besitzer, Bearbeiten, Lesen), Einladungen, Link-Freigaben.
- Speicher: belegter Platz.
- Daten: alles exportieren (gibt es schon als Backup), Sync für dieses Gerät ausschalten, **Konto löschen**
  (DSGVO; löscht D1-Zeilen, DO-Daten und R2-Objekte, Abo wird gekündigt).

## 6. Recht & Betrieb (Deutschland)

- Impressum, Datenschutzerklärung (Cloudflare, Zahlungsanbieter, E-Mail-Dienst als Auftragsverarbeiter),
  AGB/Nutzungsbedingungen. Widerruf/Rechnungen übernimmt der MoR.
- Gewerbeanmeldung bzw. Kleinunternehmer-Frage mit Steuerberater klären.
- Missbrauch: E2E heißt, Inhalte sind nicht prüfbar – Meldeweg für öffentliche Links vorsehen.
- Monitoring: Cloudflare-Logs, Fehler per Sentry (Free), Backups von D1 (Time Travel) .

## Umsetzung in Phasen

| Phase | Ergebnis | Grob |
|---|---|---|
| 0 | Repo-Struktur: `server/` als Worker-Projekt (Wrangler), gemeinsame Typen; lokale Entwicklung mit `wrangler dev` | 1–2 Tage |
| 1 | **Accounts**: E-Mail-Code + Google/Apple/GitHub/Microsoft, Konto-Seite (Geräte, Abmelden, Löschen), Bereiche/Mitglieder/Einladungen in D1 – **gebaut** (Tauri-Deep-Link für OAuth offen) | 1 Woche |
| 2 | **Schlüssel**: Konto-Schlüssel, Wiederherstellungsschlüssel, QR-Kopplung (Login + Schlüssel) | 1 Woche |
| 3 | **Sync eigener Geräte**: Y.Doc je Notiz, Index-Doc, DO-Log, Outbox, Migration, Dateien nach R2 | 2–3 Wochen |
| 4 | **Bezahlung**: Checkout über `BillingProvider`, Webhook, Plan-Prüfung, Kundenportal, Rechtstexte | 1 Woche |
| 5 | **Teilen & Zusammenarbeit**: Bereiche, Einladungen, Rollen, Live-Cursor, Link-Freigabe | 2 Wochen |
| 6 | Passkeys/PRF, Ordner-Vaults, Team-Plan | später |

Phase 3 ist der riskante Teil (Yjs-Umbau des Editors, 20k Notizen, Offline-Fälle) – dafür früh einen
Prototyp mit zwei Browsern bauen, bevor Accounts/Bezahlung poliert werden. Passend zur Release-Bündelung kommt
Sync als ein großes Release (z. B. 0.7 „Beta“, auf Einladung), nicht häppchenweise.

## Entscheidungen

| Frage | Stand |
|---|---|
| Zahlungsanbieter | später; Code bleibt anbieter-neutral (`BillingProvider`) |
| Kostenloser Sync | nein. Teilen braucht Abo, Mitarbeiten nicht. |
| Wiederherstellung | Passkey (PRF) als Standard + Wiederherstellungsschlüssel für alle; Passphrase optional; Vertrauensperson später |
| Domain | `notes.maltee.dev/api/*` per Worker-Route (DNS-Eintrag muss proxied sein) |
| Paketmanager | pnpm (umgestellt), `server/` wird ein Paket im pnpm-Workspace |
| Auth (Phase 1, gebaut) | Better Auth im Worker, D1 (`server/migrations/`), E-Mail-Code + optionale OAuth-Anbieter, Cookie im Web / Bearer in Tauri |
| Tauri-Login | Vorerst nur E-Mail-Code. OAuth per System-Browser + Deep Link `mitschrift://auth` (Tauri-Plugin `deep-link`, Rust) und Token im Schlüsselbund sind noch offen. |
| Einladung | Link `#sync=<Bereich>.<Schlüssel>.<Einladung>`; Einladung einmalig, 7 Tage, Rolle Bearbeiten/Lesen; Beitritt braucht Anmeldung. Phase 2 ersetzt den Link-Schlüssel durch Konto-Schlüssel. |
| WebSocket-Auth | Einmal-Ticket (60 s) per `POST …/ticket`, gleich für Web und Tauri |
| Abo-Prüfung | Hook `canCreateSpace` (`server/src/spaces.ts`) liefert noch immer `true` (`TODO Abo`) |
| Preis | offen |
