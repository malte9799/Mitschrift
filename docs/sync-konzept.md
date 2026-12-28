# Mitschrift Sync – Konzept

Stand: Dezember 2026. Entwurf; Sync-Prototyp, Accounts (Phase 1) und Schlüssel (Phase 2) sind gebaut. Preise und Free-Tier-Grenzen der Anbieter stammen aus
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

Das Abo (3 €/Monat, 30 €/Jahr) deckt das bei Weitem; der größte Kostenblock sind die Gebühren des Zahlungsanbieters.

## Sync je Vault (Stand 0.8, ohne Teams)

Sync ist eine **Option eines Vaults**, kein globaler Schalter: ein Vault wird als Ganzes mit einem eigenen Bereich (Space) abgeglichen, nur zwischen den Geräten desselben Kontos. **Teilen ist davon getrennt:** Es gilt je Notiz oder Ordner (Notiz samt Unterseiten) und geht in **jedem** Vault, auch ohne Sync (App-Speicher oder Ordner). Eine Freigabe gehört dem Konto, nicht einem Bereich (siehe „Teilen je Notiz oder Ordner“ unten). Bereichs-Mitglieder und -Einladungen bleiben im Servercode, die App zeigt sie nicht; Teams kommen später. Tags und Bilder bleiben ungesynct.

- **Zuordnung Vault ↔ Bereich (je Gerät):** Ordner-Vaults tragen die Verknüpfung als Markierungsdatei `.mitschrift/sync.json` im Ordner (wandert mit dem Ordner, wird von der Notizsuche ignoriert); App-Speicher-Vaults stehen nach Vault-ID in `localStorage` (`mitschrift:sync-spaces`). Die alte Einzelkonfiguration `mitschrift:sync` wandert verlustfrei auf den eingebauten App-Speicher (`default`) und wird erst nach erfolgreichem Zurücklesen entfernt; der lokale Sync-Zustand (`mitschrift-sync:<Bereich>`) bleibt.
- **Mehrere App-Speicher:** je Vault eine eigene IndexedDB (`mitschrift` bleibt für den eingebauten, weitere `mitschrift-v-<id>`). Verwaltung in der Vault-Verwaltung (anlegen, umbenennen, entfernen mit Rückfrage).
- **Ordner-Vaults:** Sync läuft über den aktiven Adapter; Änderungen von außen (anderer Editor, Dateiüberwachung) fließen in den Sync (neuere `updatedAt` gewinnt), Anlegen/Löschen/Umbenennen ebenso. Es synchronisiert nur der geöffnete Vault. Beim Start gleicht der Client Datei und Sync-Stand ab; lokal gelöschte Notizen werden dabei nie als Löschung weitergegeben, und von Hand geänderte Dateien ohne neue `updatedAt` werden nur über die Dateiüberwachung erkannt.
- **Name in der Cloud:** mit dem Bereichs-Schlüssel verschlüsselt (`space.name_enc`), an den Bereich gebunden; Umbenennen aktualisiert ihn.
- **Zweites Gerät:** Nach der Anmeldung zeigt die Vault-Verwaltung „In der Cloud“ (eigene, aktive Bereiche, die hier noch nicht verknüpft sind) mit „Im App-Speicher öffnen“ oder „In Ordner laden“ (nur wo Ordner gehen; der Ordner muss neu oder leer sein). Danach ist es ein normaler lokaler Vault mit Sync.
- **Ausschalten:** „Cloud-Kopie behalten“ trennt nur dieses Gerät (andere synchronisieren weiter, Notizen bleiben); „löschen“ entfernt den Bereich auf dem Server (Besitzer). Andere Geräte erhalten beim nächsten Start 410 und schalten den Sync lokal ab („nicht mehr synchronisiert“), ohne Notizen zu verlieren.
- **Einschalten** braucht ein Abo; ohne Abo erscheint die Abo-Ansicht. Sync ist seit <unreleased> regulär verfügbar, der frühere Schalter „Sync (experimentell)“ ist entfernt (alte `?beta=…`-Links bleiben wirkungslos, der gespeicherte Schalter wird beim Start gelöscht).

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
`bearer`), Token im Keychain des Systems (macOS: `secrets.json` im App-Ordner). OAuth öffnet den System-Browser und kommt per Deep Link
`mitschrift://auth?...` zurück (Tauri-Plugin `deep-link`).

**Web:** Cookie auf `notes.maltee.dev` (gleicher Origin wie die API), `SameSite=Lax`, `HttpOnly`, `Secure`.

### QR-Login („Gerät koppeln“)

Wie bei WhatsApp/Signal Web – und das Schöne: Derselbe Ablauf überträgt gleich den Verschlüsselungsschlüssel,
neue Geräte brauchen also weder Passwort noch Wiederherstellungsschlüssel.

1. Neues Gerät erzeugt ein Einmal-Schlüsselpaar (X25519) und fragt beim Server eine Kopplungs-Anfrage an
   (`requestId`, 2 Min gültig). QR = `https://notes.maltee.dev/koppeln#r=<requestId>&pk=<publicKey>`.
2. Angemeldetes Handy scannt (Kamera-App öffnet die URL, oder Scanner in der App per `BarcodeDetector`).
   Zeigt: „Mac in Berlin, Chrome – anmelden?“ plus 6 Ziffern (`123 456`) zum Abgleich gegen Phishing.
3. Handy bestätigt → Server stellt dem neuen Gerät eine Session aus; das Handy verschlüsselt den Konto-Schlüssel
   mit `pk` und legt ihn an der Anfrage ab. Neues Gerät holt beides per WebSocket/Polling ab.
4. Der Teil nach `#` geht nie an den Server – der Server sieht `pk` nur, weil das Gerät ihn bei der Anfrage mitschickt;
   der Konto-Schlüssel selbst bleibt für ihn unlesbar.

> **Umsetzung QR-Kopplung (Phase 2):** Code `src/account/pairing.ts`, `PairViews.tsx`, Seite `/koppeln` (`src/app/PairPage.tsx`),
> Server `server/src/pairing.ts` + Plugin in `auth.ts`, Migration `0004_pairing.sql`.
> Ablauf wie oben, mit diesen Festlegungen: Das neue Gerät fragt ohne Anmeldung per `POST /api/pairing` an (je IP 10 Anfragen in
> 10 Minuten) und bekommt `requestId` und `pollSecret` (nur der Hash liegt auf dem Server); gültig 2 Minuten, einmal nutzbar. Das
> scannende Gerät ruft `info`, vergleicht den Einmal-Schlüssel des Servers mit dem aus dem QR-Code (Abbruch bei Abweichung) und meldet
> sich mit einem eigenen Einmal-Schlüssel (`scan`). Der **Abgleichscode** (6 Ziffern, `123 456`) ist ein Hash über beide Einmal-Schlüssel und steht auf beiden
> Bildschirmen. Mit „Bestätigen“ (`approve`, nur das Konto, das gescannt hat) wird der Konto-Schlüssel für den Einmal-Schlüssel des neuen
> Geräts versiegelt (AAD `pairing:<requestId>`). Das neue Gerät fragt per `GET /api/pairing/:id` (Header `X-Poll-Secret`) den Stand ab und holt
> bei „approved“ mit `POST /api/auth/pairing/claim` einmalig Sitzung und versiegelten Schlüssel. **Abweichung:** Die Sitzung kommt nicht aus dem
> GET, sondern aus dem Better-Auth-Plugin `device-pairing` (so setzt Better Auth Cookie bzw. `set-auth-token` wie bei jeder Anmeldung). Funktioniert für
> „gar nicht angemeldet“ und „angemeldet, aber gesperrt“. Der Scanner nutzt `BarcodeDetector`, sonst bleibt das Einfügen des Links; die Kamera-App
> kann `/koppeln#r=…&pk=…` direkt öffnen.

### Neues Gerät entsperren ohne Wiederherstellungsschlüssel

Nach der Anmeldung per E-Mail hat ein neues Gerät eine Sitzung, aber nicht den Konto-Schlüssel (AMK). Statt des ganzen Wiederherstellungsschlüssels
gibt es vier Wege; der Server sieht dabei den AMK nie, nur Einmal-Schlüssel und Versiegeltes.

> **Umsetzung (Phase 2b):** Code `src/account/unlock.ts`, `UnlockViews.tsx`, `PairViews.tsx` (`OfferShow`, `OfferJoin`), `userChannel.ts`, `passkey.ts`,
> `PasskeyViews.tsx`; Server `server/src/unlock.ts`, `userChannel.ts`, `passkeys.ts`; Migration `0005_unlock.sql`.
>
> 1. **Freigabe auf einem anderen Gerät** (Standard auf dem Sperrbildschirm). Das gesperrte Gerät N legt von selbst eine Anfrage an (`POST /api/unlock`,
>    Einmal-Schlüssel X25519, 2 Min, einmal nutzbar, je Konto 6 und je IP 20 in 10 Min). Tabelle `device_grant` mit `kind = 'request'` und fester
>    `user_id`: nur Geräte desselben Kontos sehen, übernehmen, bestätigen oder lehnen ab (fremde Konten bekommen 404). Die entsperrten Geräte erfahren
>    sofort davon über den **Nutzer-Kanal** (ein kleines Durable Object je Konto, `UserDO`, Hibernation-WebSockets, EU-Jurisdiktion wie `SpaceDO`,
>    Anmeldung per Einmal-Ticket; es sendet nur `{t:'unlock', op, id}`, keine Geheimnisse). Rückfall: Nachfragen beim Zurückkehren in die App (Fokus/Sichtbarkeit)
>    und alle 30 s. Das erste Gerät A, das die Anfrage öffnet, übernimmt sie; schließt es den Dialog, gibt es sie wieder frei (und merkt sich, sie nicht erneut zu zeigen).
>    Dialog: „Neues Gerät möchte Zugriff: <Gerät>, <Ort>. Zulassen?“ mit **Abgleichscode** (6 Ziffern, `123 456`), den auch N zeigt. „Ablehnen“ beendet die Anfrage.
>
>    **Abgleichscode ohne Durchprobieren (Commit-Reveal, wie der numerische Vergleich bei Bluetooth).** Beide Einmal-Schlüssel laufen über den Server; ein 20-Bit-Code
>    allein ließe sich von einem Server in der Mitte durch Probieren treffen. Deshalb: (1) A legt eine Verpflichtung `H(pkA ‖ pkN ‖ nonceA)` ab, gebildet mit dem pkN, den A sieht;
>    (2) erst danach nennt N seinen Zufallswert `nonceN` (der Server nimmt ihn nur nach einer Verpflichtung und nur einmal an); (3) dann deckt A `nonceA` auf (nur nach `nonceN`);
>    N prüft die Verpflichtung mit seinem **eigenen** pkN und dem pkA, den es sieht, und bricht bei Abweichung ab (und beendet die Anfrage); (4) beide bilden den Code aus
>    `(pkN, pkA, nonceA, nonceN)`. Ein Mittelsmann muss Schlüssel und Werte festlegen, bevor er die der anderen Seite kennt – ein Versuch mit Trefferchance 1 : 10⁶; ein untergeschobener
>    Schlüssel oder Wert lässt die Verpflichtung durchfallen oder die Codes verschieden werden. **Der Konto-Schlüssel wird erst versiegelt, wenn der Nutzer auf A bestätigt hat** („Zulassen“
>    ist erst mit angezeigtem Code möglich; der Server nimmt eine Bestätigung auch erst nach dem Aufdecken an). Versiegelt wird für den pkN, den A bei der Verpflichtung benutzt hat (AAD
>    `unlock:<id>`); N holt ihn einmal ab (`claim`, mit Geheimnis und Sitzung des Kontos).
> 2. **QR in Gegenrichtung** („Neues Gerät hinzufügen“ auf einem entsperrten Gerät, Standard dort). Für den Fall Desktop → Handy: Das entsperrte Gerät zeigt einen
>    QR-Code `…/koppeln#o=<Angebot>&pk=<Einmal-Schlüssel>&s=<Geheimnis>` (Angebot `kind = 'offer'`, an das Konto gebunden, 2 Min, einmal nutzbar, je Konto 10 in 10 Min). Das **Geheimnis `s`
>    steht nur im QR-Code** (Fragment), nie am Server. Das neue Gerät braucht **keine Anmeldung**: Es tritt mit seinem Einmal-Schlüssel **und `HMAC(s, Angebot ‖ pkN)`** bei (`join`,
>    je IP 20 in 10 Min, nur ein Gerät); der Server kann den Nachweis nicht fälschen. Das zeigende Gerät prüft ihn, bevor es Code oder Bestätigung zulässt (und vor dem Versiegeln
>    noch einmal); ein untergeschobener Schlüssel beendet das Angebot. Außerdem vergleicht N den Schlüssel des Angebots vom Server mit dem aus dem QR-Code (Abweichung = Abbruch).
>    Der Code (6 Ziffern aus beiden Schlüsseln) bestätigt, dass der Nutzer vor dem richtigen Gerät sitzt – nicht, dass jemand mit einem abfotografierten QR-Code beigetreten ist.
>    Das zeigende Gerät erfährt vom Beitritt über den Nutzer-Kanal, bestätigt und versiegelt den AMK; N holt Sitzung und Schlüssel mit dem Better-Auth-Plugin-Aufruf
>    `POST /api/auth/pairing/claim-offer` ab (einmal; ein anderes Konto oder Geheimnis bekommt nichts). Die alte Richtung („Code auf dem neuen Gerät anzeigen“, `/koppeln#r=…`) bleibt
>    als zweite Möglichkeit: Dort steht der Einmal-Schlüssel des neuen Geräts im QR-Code, der Konto-Schlüssel wird für **diesen** Schlüssel versiegelt (nie für einen, den der Server
>    nennt), der Server kann also nichts mitlesen. Alle Wege zeigen jetzt **6 statt 2 Ziffern**.
> 3. **Passkey** (siehe unten, „Entsperren mit Passkey“).
> 4. **Wiederherstellungsschlüssel**, wie bisher; zusätzlich lässt sich die beim Einrichten gesicherte `.txt`-Datei wählen statt abzutippen.
>
> **Grenzen:** (a) Wer das Konto per E-Mail übernommen hat, kann eine Anfrage stellen; ohne Zulassen auf einem echten Gerät kommt er nicht weiter. (b) Gibt es kein anderes
> entsperrtes Gerät, bleiben Passkey oder Wiederherstellungsschlüssel. (c) Ein Server kann jede Anfrage beenden oder blockieren (Dienstverweigerung), aber nicht unbemerkt eine Freigabe
> umlenken. Tests: `src/sync/keys.test.ts` (Verpflichtung, Code, Nachweis), `src/account/unlock.test.ts` (Geräte gegen einen lügenden Server), `server/test/unlock.test.ts` (Reihenfolge).

### Anmelden mit Passkey (gebaut, nur Web)

Better-Auth-Plugin `@better-auth/passkey` (Server `auth.ts`, Client `src/account/signInPasskey.ts`, `SignInPasskeyViews.tsx`, `LoginDialog.tsx`), Tabelle `passkey` (**Migration 0014 vor dem Deploy anwenden**).
Der Server hält hier den öffentlichen Schlüssel und prüft die Signatur (anders als bei den Entsperr-Passkeys). rpID = Hostname von `BETTER_AUTH_URL`, Ursprung genau `BETTER_AUTH_URL`,
immer mit Gerätesperre und auffindbar (ohne vorherige Eingabe der Adresse). Anmeldedialog: Knopf „Mit Passkey anmelden“ und Vorschlag im Adressfeld (bedingte Oberfläche); Einstellungen → Konto → „Anmelde-Passkeys“.
Die Endpunkte ohne Sitzung sind je IP begrenzt; Registrieren, Umbenennen und Löschen verlangen eine Sitzung und gelten nur für eigene Passkeys (Registrieren sogar eine frische, `freshAge` 1 Tag).
**Getrennt von den Entsperr-Passkeys:** ein Entsperr-Passkey (PRF) ist kein Anmelde-Passkey; wer mit Passkey anmelden will, richtet ihn zusätzlich ein. Die Anmeldung per Passkey entsperrt die Verschlüsselung nicht
(Entsperren bleibt ein eigener Schritt). In der App aus (kein WebAuthn); dort läuft die Anmeldung über den System-Browser (s. u. „App-Anmeldung über den Browser“). Lokal passt nur der Ursprung aus `BETTER_AUTH_URL` (`*.localhost`-Geräte nicht).
Denkbar, aber nicht gebaut: ein einziger Passkey für beides, wenn die PRF-Erweiterung in die Abläufe des Plugins eingehängt wird (`registration.extensions`/`authentication.extensions` plus `extensions` im Client-Aufruf; die PRF-Ausgabe wiche über `returnWebAuthnResponse` heraus).

### App-Anmeldung über den Browser (gebaut, nur Tauri)

RFC 8252 mit PKCE; kein Token in einer Adresse, kein Abfragen im Kreis (ein reines Polling wäre wie beim Device-Code-Phishing erschleichbar). Server `server/src/appLogin.ts` + Plugin `appLogin` in `auth.ts`,
Tabelle `app_login` (Migration `0015_app_login.sql`), App `src/account/appLogin.ts`/`appLoginCore.ts`, Seite `src/app/AppLoginPage.tsx` (`/app-login`, schaltet Konto und Sync wie `/koppeln` ein).
1. App: `verifier` (32 Byte, nur im Arbeitsspeicher dieses Versuchs), `challenge = base64url(SHA-256(verifier))` → `POST /api/auth/app-login/start` (je IP 10/10 Min) → `requestId` (128 Bit, 10 Min gültig).
2. App öffnet `…/app-login?r=<requestId>[&s=mitschrift-beta]` im System-Browser (Produktion `https://notes.maltee.dev`; Entwicklungs-Build `VITE_WEB_ORIGIN`, Vorgabe `http://localhost:5190`).
3. Seite: nicht angemeldet → normaler Anmeldedialog (E-Mail-Code, Google/Apple/GitHub/Microsoft mit Rückkehr auf dieselbe Adresse, Passkey). Angemeldet → „Mitschrift-App anmelden als <E-Mail>?“ mit Warnung; **Bestätigen** → `POST /api/app-login/approve` (Cookie, `guardCustomRoute` prüft den Ursprung, je Konto 10/10 Min):
   atomar `pending → approved`, Konto gemerkt, Hash eines frischen 256-Bit-Einmal-Codes abgelegt; Antwort `{code}`. Ein zweites Bestätigen scheitert (409).
4. Seite öffnet `mitschrift://auth?r=…&code=…` und zeigt den Code mit „Kopieren“ („Falls sich die App nicht öffnet: Code in der App einfügen“).
5. App (Deep Link oder eingefügter Code; Links mit fremder `r` werden ignoriert) → `POST /api/auth/app-login/claim {requestId, code, verifier}` (je IP 20/10 Min): Zeile da, nicht abgelaufen, `approved`, `SHA-256(verifier) = challenge` und `hash(code)` (beide zeitkonstant), dann ein einziges
   `UPDATE … SET status='claimed' WHERE status='approved' … RETURNING user_id` → Sitzung wie beim Kopplungs-Plugin (`set-auth-token`). Jeder Fehler ist derselbe 400er; nach 5 Fehlversuchen ist die Anfrage verbrannt.
Wer nur den Link der Seite kennt (Phishing), hat weder Verifier noch Code. Offen: Auf macOS funktionieren Deep Links nur in der gebauten App (nicht in `tauri dev`), dort bleibt das Einfügen des Codes.

### Entsperren mit Passkey (WebAuthn PRF)

Nur zum **Entsperren** (die Passkey-Anmeldung ist davon getrennt, s. u. „Anmelden mit Passkey“). Beim Anlegen (`navigator.credentials.create`, auffindbarer Passkey mit Nutzerprüfung, `extensions.prf.eval` mit einem
zufälligen Salt je Passkey) liefert der Passkey eine geheime PRF-Ausgabe; daraus wird per HKDF ein AES-GCM-Schlüssel, der den AMK verpackt (AAD `passkey:<Konto>:<Passkey>`).
Der Server (`passkey_wrap`) hält je Passkey `credential_id`, Salt und das Verpackte (nur eigene Zeilen; Liste, Hinzufügen, Entfernen; höchstens 10). Entsperren:
`navigator.credentials.get` mit `allowCredentials` und `evalByCredential` vom Server, Auspacken, fertig. RP-ID ist der Hostname (`notes.maltee.dev`, lokal `localhost`);
synchronisierte Passkeys (iCloud-Schlüsselbund, Google-Passwortmanager) sind auf einem neuen Gerät desselben Ökosystems gleich da.

- **Erkennung:** `PublicKeyCredential.getClientCapabilities()` (`extension:prf`), wo vorhanden; sonst „vielleicht“, und beim Anlegen zeigt sich es: Kommt weder eine PRF-Ausgabe
  noch `prf.enabled` zurück, bricht das Anlegen mit einer klaren Meldung ab (der unbrauchbare Passkey bleibt in der Passkey-Verwaltung des Anbieters und lässt sich dort löschen).
  Manche Authenticatoren liefern PRF erst beim Abfragen, nicht beim Anlegen: dann folgt eine zweite Berührung.
- **Tauri-App:** ausgeblendet (WebAuthn läuft im Webview nicht).
- **UI:** Einstellungen → Konto → „Passkey hinzufügen (Face ID / Touch ID)“ mit Liste (Name, Datum, Entfernen); nach dem Einrichten der Verschlüsselung wird gleich einer angeboten;
  auf dem Sperrbildschirm „Mit Passkey entsperren“, wenn das Konto einen hat und der Browser es kann.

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

Neue Geräte im Normalfall: Freigabe auf einem vorhandenen Gerät oder QR-Kopplung, sonst Passkey (siehe „Neues Gerät entsperren ohne Wiederherstellungsschlüssel“).

> **Umsetzung Phase 2 (Stand der Umsetzung):** Code in `src/sync/keys.ts`, `src/sync/spaceKeys.ts`, `src/account/keyState.ts`,
> `src/account/keystore.ts`, Server `server/src/accountKeys.ts` und `spaces.ts`, Migration `0003_keys.sql`.
>
> - **Bausteine:** X25519 aus `@noble/curves` (WebCrypto kennt X25519 nicht überall, z. B. WebKitGTK in der Linux-App),
>   HKDF und AES-256-GCM per WebCrypto. „Versiegeln“ (Sealed Box): kurzlebiges X25519-Paar, ECDH, HKDF (Salt = beide
>   öffentlichen Schlüssel), AES-GCM; das „zusätzlich authentifizierte“ Feld (AAD) bindet den Zweck (`space:<id>:v<n>`,
>   `amk:<Nutzer>`, `pairing:<Anfrage>`), damit der Server Zeilen nicht vertauschen kann.
> - **Konto-Schlüssel (AMK)**: 32 Zufallsbytes je Konto, dazu ein X25519-Paar. Server (`account_keys`): öffentlicher Schlüssel,
>   privater Schlüssel (mit dem AMK verschlüsselt), AMK verpackt mit dem **Wiederherstellungsschlüssel** (32 Zufallsbytes,
>   angezeigt als Base32 in 13 Vierergruppen `XXXX-XXXX-…`). Auf dem Gerät liegt der AMK nie im localStorage, sondern in der
>   IndexedDB `mitschrift-keys`, verschlüsselt mit einem **nicht exportierbaren** WebCrypto-Geräteschlüssel (`CryptoKey`). Ausnahme Mac-App: dort liegt der Geräteschlüssel als Bytes in `secrets.json` (0600) und ist für Programme desselben Benutzers lesbar; sonst fragte der Schlüsselbund nach jedem Update neu.
>   Abweichung: Der AMK selbst ist kein `CryptoKey`, weil er für Kopplung und neuen Wiederherstellungsschlüssel als Rohbytes
>   gebraucht wird; er steht nur kurz im Speicher.
> - **Zustände nach der Anmeldung:** `setup` (Konto hat keine Schlüssel: erzeugen, Wiederherstellungsschlüssel einmal anzeigen,
>   erst nach Abtippen der ersten Gruppe hochladen), `locked` (Schlüssel existieren, dieses Gerät hat keinen AMK: Entsperren,
>   Sync bleibt aus), `ready`. Abmelden entfernt die Schlüssel dieses Kontos vom Gerät.
> - **Bereichs-Schlüssel mit Version:** Das Bereichs-Geheimnis (die bisherige Eingabe von `deriveKeys`) hat eine Versionsnummer.
>   Tabelle `space_key(space_id, user_id, version, wrapped_key)`: je Mitglied und Version ein versiegeltes Geheimnis. Der lokale Speicher
>   hält nur die Bereichs-ID; die entpackten Geheimnisse liegen (wieder mit dem Geräteschlüssel verschlüsselt) im Zwischenspeicher,
>   damit der Sync auch ohne Netz startet. Jede verschlüsselte Nachricht beginnt mit 2 Byte Schlüssel-Version, dann IV und
>   Chiffretext; Nachrichten aus Phase 1 (ohne Kopf) bleiben als Version 1 lesbar. **Der Schlüssel für Dokument-IDs stammt für
>   immer aus Version 1**, die IDs bleiben über Rotationen stabil; nur der Inhalts-Schlüssel wechselt. Neue Mitglieder bekommen alle
>   Versionen (sie sollen auch Altes lesen). Folge: Wer früher Mitglied war, kann die undurchsichtigen Dokument-IDs weiter berechnen
>   (sieht aber nichts Neues, der Server sperrt ihn).
> - **Einladung ohne Schlüssel im Link:** `#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>`. Der Server speichert den Token-Hash und das
>   Einladungs-Geheimnis **verschlüsselt mit dem aktuellen Bereichs-Schlüssel** (`space_invite.enc_secret`). Der Eingeladene löst mit
>   seinem öffentlichen Schlüssel und `HMAC(Einladungs-Geheimnis, öffentlicher Schlüssel)` ein; er ist `pending_key` (kein Zugriff). Ein
>   Besitzer-Gerät sieht ihn (Hinweis per WebSocket, `{t:'notice', kind:'members'}`), entschlüsselt das Einladungs-Geheimnis, prüft den
>   HMAC (ein Server, der einen eigenen Schlüssel einträgt, besteht das nicht), verpackt alle Schlüssel-Versionen für den Eingeladenen
>   und lädt sie hoch; erst dann ist er `active`. Der Eingeladene sieht „Warte auf Freigabe durch ein Gerät des Besitzers“ und fragt alle
>   5 s nach. Vereinfachung: Nur **Besitzer**-Geräte geben frei (Bearbeiter nicht).
> - **Altbestand:** Liegt noch ein Geheimnis aus Phase 1 im localStorage und der Server hat keinen Schlüssel für dieses Konto, wird es als
>   Version 1 für das Konto verpackt, hochgeladen und aus dem localStorage gelöscht (`migrateLegacySecret`). Alte Einladungslinks
>   (mit Schlüssel) gibt es nicht mehr.
>
> **Mitglied entfernen und Rotation (Phase 2):** `DELETE /api/spaces/:id/members/:userId` (nur Besitzer, nicht sich selbst) löscht Mitgliedschaft,
> verpackte Schlüssel und offene Tickets, schließt die offenen WebSockets des Entfernten (Code 4403; die Verbindungen tragen dafür die Nutzer-ID im
> Anhang) und merkt `needs_rotation` vor. Das Besitzer-Gerät erzeugt danach Version n+1, verpackt sie für alle verbleibenden aktiven Mitglieder
> (`POST …/rotate`; der Server prüft nur Vollständigkeit und die laufende Version) und nutzt sie sofort für neue Nachrichten; die anderen Geräte
> erhalten `{t:'notice', kind:'keys'}` und holen die Version nach (fehlt sie beim Entschlüsseln, fragt die Engine einmal beim Server nach).
> Ging das Besitzer-Gerät zwischen Entfernen und Rotation offline, holt das nächste Besitzer-Gerät die Rotation nach (`needs_rotation`).
> Die Öffentlichen Schlüssel der Mitglieder kommen vom Server und werden vor dem Verpacken gegen den Einladungs-Nachweis geprüft –
> ein untergeschobener Schlüssel bricht die Rotation ab. Der Entfernte kann nach dem Entfernen nichts Neues mehr lesen (Server sperrt, und es
> gibt keinen Schlüssel n+1 für ihn); was er vorher schon hatte, bleibt in seiner Hand.
>
> **Bekannte Lücken Phase 2:** (1) Mitglieder aus der Zeit vor Phase 2 haben keinen Einladungs-Nachweis; ihren öffentlichen Schlüssel holt das
> Besitzer-Gerät beim ersten Rotieren vom Server (Vertrauen beim ersten Mal). (2) Nur Besitzer-Geräte geben frei; ist keines online, bleibt
> der Eingeladene wartend. (3) Notizen, die auf einem gesperrten oder nicht angemeldeten Gerät geändert werden, gehen erst beim nächsten Seeding
> hoch (Sync ist dann aus). (4) Kein Neuanfang eines Kontos nach Verlust aller Geräte und des Wiederherstellungsschlüssels. (5) Die
> Anzeige der Mitglieder nennt E-Mail-Adressen allen Mitgliedern. (6) Der Konto-Schlüssel ist als Rohbytes verschlüsselt mit dem
> Geräteschlüssel abgelegt (nicht selbst ein `CryptoKey`).

**Bereiche (Spaces)**: Jede geteilte Einheit hat einen eigenen symmetrischen Bereichs-Schlüssel. Der persönliche
Bereich ist einer davon. Teilen = Bereichs-Schlüssel mit dem Public Key des Eingeladenen verpacken.
Entfernen eines Mitglieds = Schlüssel rotieren (neue Daten nur noch mit neuem Schlüssel).

**Teilen je Notiz oder Ordner** (Neufassung, löst die Link-Freigabe an Bereichen ab; Migration `0011_share_owner.sql`):

- **Was geteilt wird:** eine Notiz (Art `note`) oder ein **Ordner** (Art `folder`). Das Datenmodell kennt keine Ordner-Entität, nur Unterseiten (`parentId`); ein Ordner ist deshalb eine Notiz **mit allen Unterseiten, auch später angelegten**. Der Raum hat dann ein Verzeichnis-Dokument `s` (`tree`: Notiz-ID → Titel, Eltern-ID) und je Notiz ein Dokument `n:<id>`. Teilen geht in jedem Vault, mit oder ohne Sync; Sync (nur eigene Geräte) und Teilen (andere Personen) sind unabhängig.
- **Besitz und Abo:** `share.owner_id` ist das Konto; `space_id` ist nur noch Altbestand (nullable). Anlegen und Einladen braucht das Abo des Besitzers, Eingeladene brauchen nur ein kostenloses Konto. Endet das Abo, ist der Raum pausiert (lesen ja, schreiben nein).
- **Zugriff** (`share.access`): `invited` (Standard, nur eingeladene Personen; Zugang per Link allein wird mit 403 `invite_only` abgelehnt), `link_read`, `link_edit` (Link mit Schlüssel im Fragment, ohne Konto). Der Schlüssel ändert sich nie durch einen Wechsel des Zugriffs; reine Link-Zugriffe bleiben wie bei der alten Link-Freigabe (`#k=…&w=…`, dazu `&v=<Schlüssel-Version>` ab Version 2).
- **Personen** (`share_member`: Freigabe, E-Mail, Konto, Rolle `viewer|editor`, Status `pending|active`, versiegelter Schlüssel, Schlüssel-Version): Die Einladung sucht die E-Mail-Adresse (`POST /api/shares/lookup`, nur Besitzer mit Abo, je Konto 30 je 10 Minuten). Gibt es das Konto, versiegelt das Besitzer-Gerät den Freigabe-Schlüssel für dessen öffentlichen Konto-Schlüssel (X25519, Bindung `share:<id>:v<n>`). Gibt es kein Konto, bleibt die Einladung `pending`. Bei der ersten Einladung schickt der Server in beiden Fällen eine Mail ohne Inhalt und ohne Schlüssel („… hat etwas mit dir geteilt“, ggf. mit dem Hinweis, ein kostenloses Konto anzulegen); ein Besitzer-Gerät versiegelt später (`ownerDuties`, alle 2 Minuten und beim Start). Vertrauen in den öffentlichen Schlüssel einer E-Mail-Adresse ist „beim ersten Mal dem Server“ (TOFU); eine Prüfung per Sicherheitscode ist noch offen.
- **Entfernen = Rotation:** Person entfernen setzt `needs_rotation`; ein Besitzer-Gerät erzeugt einen neuen Schlüssel (Version n+1) und ein neues Schreib-Geheimnis, versiegelt ihn für alle übrigen aktiven Personen und leert den Raum (`POST /api/shares/:id/rotate`). Alte Links tragen die alte Version und bekommen 410; die entfernte Person kann neue Daten nicht entschlüsseln. Die Oberfläche sagt dem Besitzer, dass der alte Link nicht mehr funktioniert.
- **Vermittlung durch das Besitzer-Gerät:** Das Gerät mit offenem Vault spiegelt Yjs-Updates zwischen Notiz und Raum, **auch ohne Sync**. Quelle ist bei synchronisierten Vaults die Sync-Engine (Liste der Freigaben im Index, `shares`), sonst `LocalNotes` (`src/sync/localNotes.ts`): ein Yjs-Dokument je geteilter Notiz, gesichert in einer eigenen IndexedDB (`mitschrift-share:<Vault>`), Änderungen aus dem Raum gehen zurück in den Vault (`putSynced`), Änderungen im Vault werden in das Dokument eingerechnet. Die Liste der Freigaben liegt dort lokal (App-Speicher: localStorage; Ordner-Vault: `.mitschrift/shares.json`) und wandert beim Einschalten des Syncs in den Index (beim Ausschalten zurück). Ist das Gerät offline, sehen andere den letzten Stand; ihre Änderungen warten im Raum.
- **Mit mir geteilt:** `GET /api/shares/shared-with-me` listet Freigaben, zu denen mein Konto eingeladen ist (mit verschlüsseltem Titel `title_enc`, das Gerät entschlüsselt ihn). `GET /api/shares/:id/mine` liefert meinen versiegelten Schlüssel. Die App öffnet sie unter `/geteilt/<id>` im Gast-Editor (lesen oder bearbeiten je nach Rolle); ein Link `/s/<id>` ohne `#` führt dorthin.
- **Datenschutz:** Der Server verarbeitet nun auch die **E-Mail-Adressen der Eingeladenen** (Tabelle `share_member`, bis die Freigabe endet oder die Person entfernt wird; mit dem Konto der Besitzerin bzw. des Besitzers gelöscht). Die Einladungs-Mail enthält weder Inhalt noch Schlüssel.
- **Aufgeschoben:** Teams, Veröffentlichen im Web, Bilder und Dateien in Freigaben, Sicherheitscode zur Prüfung der Schlüssel, Push statt Abfrage für ausstehende Einladungen.

Die folgenden Punkte beschreiben die erste Fassung (Link-Freigabe je Bereich); Zugang, Ticket, Relay und Widerruf gelten sinngemäß weiter.

**Link-Freigabe** (lesen/bearbeiten ohne Account; Phase 5, gebaut): Eine Notiz wird per Link geteilt,
`https://notes.maltee.dev/s/<Freigabe-ID>#k=<K_s>` (lesen) bzw. `…#k=<K_s>&w=<Schreib-Geheimnis>` (bearbeiten). Alles Geheime steht nach dem `#` und
kommt nie zum Server (die Seite `/s/:id` setzt `Referrer-Policy: no-referrer` und ruft die API nur mit der ID auf).

- **Eigener Sync-Raum je Freigabe:** `ShareDO` (Durable Object, EU) hält genau ein verschlüsseltes Dokument (`server/src/shareRoom.ts`);
  D1 `share(id, space_id, created_by, write_hash, created_at, revoked_at)` (Migration `0009_shares.sql`). Verschlüsselt wird mit denselben
  Bausteinen wie bei Bereichen: `K_s` ist ein Bereichs-Geheimnis in Version 1 (HKDF → AES-GCM, HMAC-Dokument-ID über den festen Schlüssel `s`).
  Der Raum nimmt nur die Dokument-ID des ersten Updates an und ist auf 25 MB begrenzt.
- **Zugang ohne Konto:** `POST /api/shares/:id/ticket` (je IP begrenzt: 40 je 10 Minuten) prüft Widerruf (410) und Schreib-Geheimnis (nur der Hash `SHA-256`
  liegt in D1; kein Geheimnis = Betrachter, richtiges = Bearbeiter, falsches = 403) und gibt ein signiertes Ticket (HMAC, 60 s, ohne Speicher) mit der Rolle.
  Mit dem Ticket gehen `GET …/updates` und der WebSocket. Betrachter können nicht schreiben (der Server lehnt `update` ab) und bleiben unsichtbar
  (ihre Präsenz wird nicht weitergegeben); Bearbeiter haben Cursor. Das Schreib-Geheimnis sieht der Worker beim Verbinden kurz, speichert es aber nie.
- **Vermittlung (Relay):** Die Notiz bleibt in ihrem Bereich. Jedes Mitglieder-Gerät mit Schreibrecht, dessen Sync läuft, spiegelt Yjs-Updates in beide
  Richtungen zwischen Notiz-Dokument und Freigabe-Dokument (`src/sync/shareRelay.ts`; es meldet sich als Mitglied am Ticket-Endpunkt an, `relay: true`).
  Yjs-Updates sind idempotent: mehrere vermittelnde Geräte stören sich nicht. Die Liste der Freigaben steht verschlüsselt im Index des Bereichs
  (`shares`: Freigabe-ID → `{ noteId, key, writeSecret?, role, createdAt }`; je Freigabe-ID ein Eintrag, damit eine Notiz mehrere Links haben kann), so kann
  jedes Mitglieder-Gerät vermitteln und widerrufen. Ist gerade kein Mitglieder-Gerät online, sehen Besucher den letzten Stand, und Änderungen von Bearbeitern
  bleiben im Raum, bis ein Gerät zurückkommt (Offline-Fall im Test abgedeckt). Der Titel steht als `meta.title` im Raum (vom Bereich aus gesetzt).
- **Widerruf:** `DELETE /api/shares/:id` setzt `revoked_at` (der Link ist sofort tot: 410), leert das Durable Object und schließt alle Verbindungen (Code 4410);
  danach fliegt der Index-Eintrag. Die Zeile bleibt 30 Tage (damit Besucher „widerrufen“ sehen), dann räumt der tägliche Lauf sie weg. Von „lesen“ zu „bearbeiten“ wechselt
  man mit einem neuen Link (neue Geheimnisse) und widerruft den alten.
- **Abo:** Freigaben erstellen braucht ein gültiges Abo des **Bereichs-Besitzers** (wie Einladen; Mitglieder mit Schreibrecht dürfen, der Besitzer zahlt).
  Endet es, ist der Raum pausiert wie der Bereich (lesen geht, `update` wird abgelehnt, `paused`). Die Aufbewahrung löscht Freigaben zusammen mit dem Bereich;
  auch beim Löschen von Bereich oder Konto werden ihre Durable Objects geleert.
- **Bilder und Dateien** werden noch nicht mitgeteilt: Besucher sehen den Platzhalter „Bild nicht geteilt“ (https-Bilder erscheinen als Bild).
- **Was der Server sieht:** dass es eine Freigabe zu einem Bereich gibt, Erstell- und Widerrufszeit, Größe und Zeitpunkte der verschlüsselten Updates, die
  IP-Adresse von Besuchern nur für die Mengenbegrenzung (24 h). Weder `K_s` noch Titel oder Inhalt.

**Absicherung des Teilens (Stand 0.8):**
- **Ticket-Bindung:** Das 60-Sekunden-Ticket für die Verbindung zum Raum ist an Schlüssel-Version, Zugriffsart und (bei Besitzer/Mitglied) das Konto gebunden, bei Link-Bearbeitern zusätzlich an den Anfang des Schreib-Nachweises. Nach einer Rotation oder Zugriffsänderung gilt ein altes Ticket nicht mehr; offene Link-Verbindungen schließt der Server bei einer Zugriffsänderung.
- **Rotationssperre:** Wird eine Person entfernt oder der Link-Zugriff entzogen, setzt der Server `needs_rotation`. Bis ein Besitzer-Gerät den Schlüssel erneuert hat, gibt er nur dem Besitzer Tickets, und Einladen, Versiegeln und Rollenwechsel antworten mit 409 (`rotated`).
- **Schlüssel-Pinning (TOFU):** Der öffentliche Schlüssel einer eingeladenen Person wird beim ersten Mal lokal gemerkt (`invitee:<E-Mail>`), ebenso der des Besitzers beim Öffnen einer Freigabe (`owner:<E-Mail>`). Weicht er später ab, gibt es `KeyChangedError`; der Besitzer muss nach Rückfrage bei der Person bestätigen (`trustInviteeKey`), erst dann wird versiegelt. Beim Besitzer-Schlüssel zeigt die Freigabe eine Warnung (`ownerKeyChanged`).
- **Herkunfts-MAC:** Der versiegelte Freigabe-Schlüssel trägt einen HMAC, den der Besitzer mit dem gemeinsamen X25519-Geheimnis aus seinem Konto-Schlüssel und dem Schlüssel der Person bildet; der Empfänger prüft ihn gegen den (gepinnten) Besitzer-Schlüssel. Grenze: Der **erste** Abruf des Besitzer-Schlüssels vom Server ist nicht überprüfbar (Vertrauen beim ersten Sehen); ältere Freigaben ohne MAC zeigen „Herkunft nicht bestätigt“ (`keyAuthenticated: false`).
- **Bestätigte E-Mail:** Teilen und Eingeladenwerden setzen `emailVerified = 1` voraus (Einladungen laufen über die Adresse). Konten ohne bestätigte Adresse, etwa Microsoft ohne den Claim `email_verified`, können weder teilen noch eingeladen werden.
- **Grabsteine:** Beim Widerruf oder Löschen einer Freigabe bleibt ihre ID in `share_gone` stehen und wird nie wieder vergeben; die Zeile `share` selbst räumt der Lauf nach 30 Tagen weg.
- **Einladungs-Mails:** höchstens eine Mail je Freigabe und Empfänger am Tag, je Empfänger höchstens drei am Tag, dazu ein Tagesdeckel und 30 Einladungen je Stunde und Konto. Die Zähler speichern nur Hashes, keine Adressen. Die Einladung gilt auch, wenn keine Mail rausgeht.
- **Aufbewahrung:** Freigaben eines Besitzers ohne gültiges Abo werden nach 90 Tagen samt Personen gelöscht (Durable Object geleert, Grabstein, Zeilen); etwa 14 Tage vorher kommt die Warn-Mail (`deletion_warned_for`).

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

> **Prototyp (Stand der Umsetzung):** Ein Index-Y.Doc je Bereich (`notes`: Map je Notiz mit Metadaten; `folders`: Ordner mit Aussehen; `tags`: Tag-ID → Name und Farbe, `null` = gelöscht, `into` = in einem anderen Tag aufgegangen, siehe `src/sync/tags.ts`),
> ein Y.Doc je Notiz (Feld `default`, lazy). Dokument-ID für den Server = HMAC des Schlüssels `index`/`n:<Notiz-ID>`;
> der Klartext-Schlüssel steckt verschlüsselt in der Nachricht. Schlüssel: 32 Byte im Einladungslink, per HKDF in
> AES-GCM- und HMAC-Schlüssel getrennt. Seeding nur für Notizen, die der Index noch nicht kennt (nach dem ersten
> Abgleich) – so entsteht beim Beitreten kein doppelter Inhalt. Seeden zwei Geräte dieselbe Notiz, bevor sie voneinander wissen (Index-Update kommt spät, beide offline), baut jedes den Anfangszustand in einem Hilfsdokument mit aus Notiz-ID und Inhalt abgeleiteter clientID (SHA-256); die Einträge sind bytegleich und verschmelzen zu einem Satz statt den Inhalt doppelt zu zeigen. Code: `src/sync/`, `server/`.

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
| Mit Konto, ohne Abo | in Notizen und Ordnern, zu denen man eingeladen wurde, **mitarbeiten** (lesen und bearbeiten, je nach Rolle), Link-Freigaben öffnen. Eigene Notizen syncen nicht, eigene teilen geht nicht. |
| Mit Abo (**3 €/Monat oder 30 €/Jahr** – zehn Monate zahlen, zwölf nutzen; entschieden) | eigene Vaults zwischen Geräten syncen, Notizen und Ordner **teilen** (Personen einladen, Links), z. B. 10 GB Dateien |
| Später: Team | pro Person, gemeinsame Verwaltung |

Speicher und Kosten eines geteilten Bereichs zählen beim Besitzer (der zahlt). Mitarbeiter ohne Abo
brauchen trotzdem ein Konto (für Schlüsselpaar und Rolle) – Anmeldung per E-Mail-Code oder SSO reicht.

Abo endet → nichts wird gelöscht: Die Bereiche des Besitzers sind **nur noch lesbar (pausiert)**: Der Server nimmt von
niemandem mehr Änderungen an, Mitglieder lesen weiter, auf den Geräten bleiben Änderungen in der Warteschlange
(„Sync pausiert – Abo des Besitzers abgelaufen“). Cloud-Daten bleiben 90 Tage lesbar; danach löscht der tägliche Aufräum-Lauf
(siehe „Aufbewahrung und Löschen“). Wer wieder abonniert, macht dort weiter, wo er war.

**Polar umgesetzt:** `server/src/billing/polar.ts` (ohne SDK): Checkout (`POST /v1/checkouts/`, `external_customer_id` = Konto-ID, Rücksprung `/?abo=ok`),
Kundenportal (`/v1/customer-sessions/`), Widerruf beim Löschen des Kontos (`DELETE /v1/subscriptions/{id}`), Webhook `POST /api/billing/webhook/polar` mit
Standard-Webhooks-Signatur (HMAC-SHA256, ±5 Minuten) und Abbildung der `subscription.*`-Ereignisse auf `subscription`. Aktiv, sobald `POLAR_ACCESS_TOKEN` gesetzt ist;
Einrichtung und Wechsel Sandbox/Produktion: `server/README.md`. Polar ist Verkäufer (Merchant of Record) und kümmert sich um Steuern und Rechnungen.

**Umgesetzt (Phase 4, anbieter-neutral):** Tabellen `subscription` und `billing_event` (Migration `0007_billing.sql`),
`server/src/billing/` mit `BillingProvider`, Normalisierer (idempotent über die Ereignis-ID, ältere Ereignisse nach
neueren werden ignoriert) und `entitlement()`. Als einziger Anbieter gibt es `beta` (kein Geld): Zugang wird von Hand
vergeben (`server/scripts/grant.mjs`). Geprüft wird beim Anlegen von Bereichen, beim Erstellen von Einladungen und im
Durable Object beim Schreiben (Abo des Besitzers, 60 s zwischengespeichert); Lesen, Aufholen und Beitreten per
Einladung gehen immer.

**Lizenz-Hinweis:** Das Repo ist CC-BY-NC-4.0. Als Rechteinhaber darfst du selbst verkaufen; Fremd-Beiträge
(falls es welche gibt) prüfen, und für den Server-Code eine eigene Lizenz überlegen.

## Aufbewahrung und Löschen (täglicher Aufräum-Lauf)

Ein Cron Trigger (`server/wrangler.toml`, `0 3 * * *` = täglich 03:00 UTC) ruft `scheduled` im Worker auf, das
`server/src/retention.ts` ausführt. Der Lauf ist idempotent und arbeitet in Portionen (höchstens 8 Bereiche und je Tabelle
1000 Zeilen pro Lauf, der Rest kommt am nächsten Tag dran). Im Log steht je Lauf eine Zeile mit Zahlen (keine E-Mails, keine IDs).

| Was | Wann gelöscht |
|---|---|
| Bereiche (Durable-Object-Speicher, dann `space`, `space_member`, `space_key`, `space_invite`, `ws_ticket`) | Besitzer hat seit **über 90 Tagen** kein gültiges Abo: `subscription.ended_at` (Status `ended`) bzw. Ende der bezahlten Laufzeit (`current_period_end`, Status `canceled`/`past_due`). Vor dem Löschen wird das Abo frisch geprüft: wer wieder aktiv ist, behält alles. Beta-Zugänge (Status `active`, kein Laufzeitende) laufen nie ab; nur ein entzogener Zugang (`grant --revoke`) zählt wie ein beendetes Abo. Das Konto bleibt. |
| Warn-Mail an den Besitzer (Resend) | ab 14 Tage vor der Löschung, einmal je Abo-Ende (`subscription.deletion_warned_for`) |
| `verification` (Anmeldecodes, E-Mail-Wechsel; enthalten E-Mail-Adressen) | `expiresAt` überschritten |
| `session` | `expiresAt` überschritten |
| `pairing`, `device_grant` | 1 Stunde nach `expires_at` (2 Minuten Gültigkeit) |
| `space_invite` | nach `expires_at` (7 Tage; eingelöste Einladungen laufen damit ebenfalls ab), außer ein wartendes Mitglied (`pending_key`) hängt noch daran |
| `ws_ticket` | nach `expires_at` (60 Sekunden) |
| `rate_limit` | 24 Stunden nach `window_start` (vorher beim jeweils nächsten Aufruf, jetzt hier) |
| `billing_event` | 90 Tage nach `received_at` |
| `share` (widerrufen) | 30 Tage nach `revoked_at`; aktive Freigaben gehören dem Konto und bleiben bis zum Widerruf oder Löschen des Kontos (dann samt `share_member`) |

Bewusst ohne Ablauf (gelöscht mit dem Konto, `deleteAccountData`): `user`, `account`, `account_keys`, `passkey_wrap`, `passkey` (Anmelde-Passkeys),
`subscription` (Zeile des Besitzers; wird mit dem Konto gelöscht). Mitgliedschaften und Schlüssel in fremden Bereichen
leben so lange wie der Bereich.

**Sicherungen:** Cloudflare hält für D1 Wiederherstellungspunkte („Time Travel“, laut Cloudflare bis zu 30 Tage). Für
Durable-Object-Speicher ist die Dauer nicht geprüft. Gelöschtes kann deshalb noch eine Weile in Cloudflare-Sicherungen
liegen; die Datenschutzerklärung sagt das so.

Lokal ausprobieren: `wrangler dev --test-scheduled`, dann `curl "http://localhost:8788/__scheduled?cron=0+3+*+*+*"`
(der Rauchtest `pnpm --filter mitschrift-sync-server smoke` macht das mit einem Bereich, dessen Abo vor 91 Tagen endete).

## 5. Account-Verwaltung (Einstellungen → „Konto“)

Gebaut, als eigene Einträge unter „Konto“:

- **Konto:** Anmeldung, Verschlüsselung (einrichten/entsperren), Abo, Geräte (Sitzungen einzeln oder überall abmelden). Schon vorher da.
- **Profil:** Anzeigename (`updateUser` von Better Auth) und E-Mail-Adresse ändern über den Better-Auth-Ablauf `emailOtp.requestEmailChange` / `changeEmail`:
  6-stelliger Code an die **neue** Adresse (5 Minuten). Die Anfrage zählt in dieselbe Mengenbegrenzung wie das Anmelden (je Zieladresse 5/Stunde, je IP 20/Stunde,
  `otpLimit.ts`). Eine schon vergebene Adresse verrät sich nicht. Schlüssel und Bereiche hängen an der Konto-ID, nicht an der E-Mail-Adresse.
- **Entsperr-Wege:** an einer Stelle Wiederherstellungsschlüssel (neu erzeugen), Freigabe auf anderem Gerät, Passkeys. „Neu erzeugen“ braucht den entsperrten Konto-Schlüssel:
  der wird mit einem neuen Wiederherstellungsschlüssel verpackt, die Server-Zeile ersetzt (`PUT /api/account/keys/recovery`), der neue Schlüssel einmal angezeigt (gleiche Bestätigung
  wie beim Einrichten: erste Gruppe abtippen). Der alte Schlüssel ist danach ungültig, der Konto-Schlüssel bleibt derselbe.
- **Bereiche & Speicher:** eigene und geteilte Bereiche mit meiner Rolle, allen Mitgliedern, Besitzer; Besitzer ändern Rollen (Bearbeiten/Nur lesen, `PUT …/members/:id/role`,
  gilt sofort auch für offene Verbindungen) und entfernen Mitglieder (bestehender Ablauf mit Rotation); Mitglieder verlassen Bereiche (`POST …/leave`, danach Rotation wie beim Entfernen);
  Besitzer löschen Bereiche (`DELETE /api/spaces/:id`: erst Durable-Object-Speicher, dann D1-Zeilen; die Rückfrage nennt den Bereich, die betroffenen Mitglieder und den Platz).
  Bereiche haben keinen Namen (der Server kennt keine Titel), sie heißen nach den ersten 6 Zeichen der ID.
- **Speicher:** belegter Platz je eigenem Bereich und gesamt, neben dem Abo. Das `SpaceDO` führt dafür einen Zähler (Tabelle `meta`, Bytes aus Dokument-ID und verschlüsselten Daten, bei
  `append`/`compact` mitgeführt; ältere Bereiche rechnen ihn beim ersten Abruf einmal aus dem Log). Der Worker fragt die Durable Objects nur der eigenen Bereiche (`GET /api/account/overview`).
  Dateien/R2 gibt es noch nicht und zählen nicht.
- **Daten:** Export = das vorhandene Backup (Knopf öffnet es); Konto löschen.

**Konto löschen (DSGVO):** `GET /api/account/deletion-preview` liefert eigene Bereiche samt Mitgliedern; die Rückfrage listet sie. Entscheidung: Bereiche mit anderen Mitgliedern werden **mit** gelöscht
(deutliche Warnung mit E-Mail-Adressen), kein Übertragen: Dafür müsste ein neues Besitzer-Konto Abo, Schlüssel-Verpackung und Rotation übernehmen, das ist nicht „einfach“.
Ablauf: (1) Abo beim Anbieter beenden (`BillingProvider.cancelSubscription`, bei `beta` nichts; scheitert es, bleibt das Konto bestehen), (2) Durable-Object-Speicher eigener Bereiche (`wipe`),
(3) alle D1-Zeilen, (4) aus fremden Bereichen austragen (Verbindungen schließen, `needs_rotation` vormerken, damit ein Besitzer-Gerät den Schlüssel erneuert).
D1-Zeilen: `user`, `session`, `account`, `verification` (Anmelde- und E-Mail-Wechsel-Codes), `account_keys`, `passkey_wrap`, `passkey` (Anmelde-Passkeys), `device_grant`, `pairing` (als Bestätiger), `subscription`,
`space` (eigene) samt `space_member`, `space_key`, `space_invite`, `ws_ticket`, in fremden Bereichen Mitgliedschaft, Schlüssel, erstellte/eingelöste Einladungen, `rate_limit`-Zeilen mit E-Mail oder Konto-ID.
`billing_event` hat keinen Nutzerbezug (nur Ereignis-ID, Anbieter, Zeit). Ein Test (`server/test/account.test.ts`) durchsucht **jede** Tabelle nach Konto-ID und E-Mail und kennt die Tabellenliste,
damit eine neue Tabelle nicht unbemerkt vergessen wird. `rate_limit`-Zeilen (IP im Schlüssel) werden zusätzlich nach 24 Stunden bei der nächsten Anfrage gelöscht.

Noch offen aus der ursprünglichen Liste: Avatar, verknüpfte SSO-Konten verwalten, Passphrase, Einladungen/Link-Freigaben als Liste (Einladungen entstehen weiter unter „Sync“).

## 6. Recht & Betrieb (Deutschland)

**Gebaut (Entwurf):** Seiten `/impressum` und `/datenschutz` (`src/legal/`), öffentlich, Teil der App und damit offline (SPA-Fallback wie bei allen Routen: `dist/404.html`).
Verlinkt aus Einstellungen → Über Mitschrift, dem Anmelde-Dialog, dem Konto-Bereich und einer Fußzeile in der Seitenleiste.
Die Betreiber-Angaben stehen **nur** in `src/legal/operator.ts` (Platzhalter `[… eintragen]`); solange welche drin sind, zeigen beide Seiten oben einen Entwurfs-Hinweis.
`pnpm legal:check` beendet sich mit Fehler, solange Platzhalter da sind (vor dem Veröffentlichen laufen lassen; der normale Build und `pnpm test` bleiben grün; `LEGAL_STRICT=1 pnpm test` prüft dasselbe im Test).

**Inventar: was die Apps nach außen senden** (Grundlage der Datenschutzerklärung; bei jeder neuen Funktion mit Netzzugriff nachziehen):

| Wo | Ziel | Wann |
|---|---|---|
| Web | GitHub Pages / Cloudflare-Proxy (`notes.maltee.dev`) | jeder Aufruf (IP, Logs beim Anbieter) |
| Web + App | eigener Worker `/api/*`, WebSocket (`fetch`, `WebSocket`) | nur mit Konto/Sync |
| Web | `api.github.com` (neuestes Release) | Menü „Installieren → Desktop“ geöffnet |
| Web | `libraries.excalidraw.com` | Whiteboard-Bibliothek einfügen |
| Web | YouTube (nocookie), Vimeo, Spotify, Bilder von `https:`-Adressen | nur wenn der Nutzer solche Links in Notizen hat (CSP `img-src https:`, `frame-src`) |
| Web | `github.com/…/issues/new` im Browser | „Fehler melden“; gesendet wird erst dort |
| App | `github.com/…/latest.json` (Updater) | beim Start (Produktion) |
| App | Anthropic, OpenAI, `api.github.com`, iCal-Feeds | nur wenn der Nutzer das Konnektor-Feature mit eigenem Schlüssel einschaltet (`netFetch`) |
| App | Ollama `localhost:11434`, Anki `127.0.0.1:8765`, MCP-Server `127.0.0.1` | nur lokal |
| Server | Resend (`api.resend.com`) | Anmelde-E-Mails |
| – | Schriften, Excalidraw-Dateien | eigene Auslieferung, kein Drittanbieter |

Nicht gefunden: Analytics, Fehler-Tracking (Sentry o. Ä.), Werbung, Schriften-CDN, `sendBeacon`. Cloudflare Web Analytics kann per Dashboard automatisch eingefügt werden; die CSP (`script-src 'self'`) blockiert es.
**Empfehlung:** im Cloudflare-Dashboard für die Zone ausschalten.

**Noch offen (Betrieb/Recht, nicht aus dem Code zu klären):**
- Betreiber-Angaben (Name, Anschrift, E-Mail, ggf. USt-ID, zuständige Aufsichtsbehörde) und Gewerbe-/Kleinunternehmer-Frage mit Steuerberater.
- Auftragsverarbeitungsverträge mit Cloudflare, Resend, GitHub abschließen bzw. prüfen; Stand der DPF-Zertifizierungen und Resends Versandregion prüfen.
- Aufbewahrung von Cloudflare-Logs (Löschen wirkt in Sicherungen erst nach deren Ablauf; D1 Time Travel laut Cloudflare bis zu 30 Tage, siehe „Aufbewahrung und Löschen“; die Dauer für Durable-Object-Wiederherstellungspunkte ist hier nicht geklärt).
- AGB/Nutzungsbedingungen, Widerruf (liegt beim MoR), Meldeweg für Missbrauch bei öffentlichen Links (E2E: Inhalte nicht prüfbar), Verbraucherstreitbeilegung (§ 36 VSBG: Hinweis nötig oder nicht?).
- Zahlungsanbieter: Abschnitt in der Datenschutzerklärung ergänzen, sobald gewählt. Ob soziale Anmeldung (Google/Apple/GitHub/Microsoft) in Produktion aktiv ist (Secrets gesetzt), steht nicht im Code.
- Monitoring: Cloudflare-Logs, Fehler per Sentry (Free), Backups von D1 (Time Travel). Würde Sentry eingeführt, muss die Datenschutzerklärung (und die CSP) angepasst werden.

## Umsetzung in Phasen

| Phase | Ergebnis | Grob |
|---|---|---|
| 0 | Repo-Struktur: `server/` als Worker-Projekt (Wrangler), gemeinsame Typen; lokale Entwicklung mit `wrangler dev` | 1–2 Tage |
| 1 | **Accounts**: E-Mail-Code + Google/Apple/GitHub/Microsoft, Konto-Seite (Geräte, Abmelden, Löschen), Bereiche/Mitglieder/Einladungen in D1 – **gebaut** (Tauri-Deep-Link für OAuth offen) | 1 Woche |
| 2 | **Schlüssel**: Konto-Schlüssel, Wiederherstellungsschlüssel, QR-Kopplung (Login + Schlüssel), Bereichs-Schlüssel mit Version, Einladungen ohne Schlüssel, Entfernen mit Rotation – **gebaut** (Freigabe auf anderem Gerät und Passkey/PRF zum Entsperren: Phase 2b, gebaut) | 1 Woche |
| 3 | **Sync eigener Geräte**: Y.Doc je Notiz, Index-Doc, DO-Log, Outbox, Migration, Dateien nach R2 | 2–3 Wochen |
| 4b | **Konto-Verwaltung**: Profil (Name, E-Mail mit Code), Entsperr-Wege, Bereiche/Rollen/Verlassen/Löschen, Speicherzähler, vollständiges Konto-Löschen – **gebaut** | – |
| 4 | **Bezahlung**: Checkout über `BillingProvider`, Webhook, Plan-Prüfung, Kundenportal, Rechtstexte – **Plan-Prüfung und Schnittstelle gebaut** (Anbieter `beta` mit Zugang von Hand); Polar (Checkout, Portal, Webhook) gebaut, Betrieb noch offen; Rechtstexte als Entwurf gebaut (Betreiber-Angaben fehlen noch) | 1 Woche |
| 5 | **Teilen & Zusammenarbeit**: Bereiche, Einladungen, Rollen, Live-Cursor – **gebaut**; Link-Freigabe (lesen/bearbeiten ohne Konto, Widerruf, Vermittlung über Mitglieder-Geräte) – **gebaut** | 2 Wochen |
| 6 | Passkey-Anmeldung (Web: gebaut; App über System-Browser offen), Ordner-Vaults, Team-Plan | später |

Phase 3 ist der riskante Teil (Yjs-Umbau des Editors, 20k Notizen, Offline-Fälle) – dafür früh einen
Prototyp mit zwei Browsern bauen, bevor Accounts/Bezahlung poliert werden. Passend zur Release-Bündelung kommt
Sync als ein großes Release (z. B. 0.7 „Beta“, auf Einladung), nicht häppchenweise.

## Entscheidungen

| Frage | Stand |
|---|---|
| Zahlungsanbieter | Polar (Merchant of Record); Code bleibt anbieter-neutral (`BillingProvider`) |
| Kostenloser Sync | nein. Teilen braucht Abo, Mitarbeiten nicht. |
| Wiederherstellung | Passkey (PRF) als Standard + Wiederherstellungsschlüssel für alle; Passphrase optional; Vertrauensperson später. Gebaut sind der Wiederherstellungsschlüssel (Pflicht beim Einrichten), die QR-Kopplung (beide Richtungen), die Freigabe auf einem anderen Gerät und der Passkey (PRF) zum Entsperren. |
| Domain | `notes.maltee.dev/api/*` per Worker-Route (DNS-Eintrag muss proxied sein) |
| Paketmanager | pnpm (umgestellt), `server/` wird ein Paket im pnpm-Workspace |
| Auth (Phase 1, gebaut) | Better Auth im Worker, D1 (`server/migrations/`), E-Mail-Code + optionale OAuth-Anbieter, Cookie im Web / Bearer in Tauri |
| Tauri-Login | E-Mail-Code; Bearer-Token (`set-auth-token`) im **Schlüsselbund des Systems** (`secret_get`/`secret_set`, Eintrag `mitschrift-sync-session`; Altbestand aus localStorage wandert einmal hinüber; auf macOS statt Schlüsselbund die Datei `secrets.json` im App-Ordner, Rechte 0600, weil der Schlüsselbund ohne Team-ID nach jedem Update neu fragt), im Arbeitsspeicher gehalten. Zusätzlich (gebaut): Knopf „Im Browser anmelden (Google, Apple, Passkey …)“ – System-Browser auf `/app-login`, Rückkehr per Deep Link `mitschrift://auth` (Beta: `mitschrift-beta`), Plugin `deep-link` + `single-instance`; Ablauf unten („App-Anmeldung über den Browser“, **Migration 0015 vor dem Deploy anwenden**). Die OAuth-Anbieter laufen auf dem Web-Ursprung, ihre Redirect-URIs bleiben unverändert; Passkeys ebenfalls dort (rpID `notes.maltee.dev`). Checkout und Kundenportal öffnen im System-Browser, nach der Rückkehr (Fokus) wird das Abo neu abgefragt. Links (Einladung, Freigabe, Kopplung) zeigen immer auf `https://notes.maltee.dev`. Entwicklungs-Builds der App reden mit `VITE_SYNC_API` (Vorgabe `http://localhost:8787`), nie mit der Produktion. |
| Sync-Schalter | **Entfernt** (seit <unreleased>): Konto und Sync sind immer da, kein Schalter, kein `?beta=sync` nötig. `?beta=…` in alten Links wird aus der Adresse entfernt, der gespeicherte Schalter (`mitschrift:beta-sync`) beim Start gelöscht (`src/sync/legacyBeta.ts`). Gesynct wird weiterhin nur, wenn man angemeldet ist und Sync für den Vault eingeschaltet hat. |
| Einladung | Link `#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>` (ohne Schlüssel); einmalig, 7 Tage, Rolle Bearbeiten/Lesen; Beitritt braucht Anmeldung und eingerichtete Verschlüsselung. Besitzer-Gerät prüft den Nachweis und gibt den Bereichs-Schlüssel frei (Phase 2, gebaut). |
| Krypto (Phase 2, gebaut) | X25519 aus `@noble/curves` (nicht WebCrypto, wegen WebKitGTK), AES-256-GCM/HKDF per WebCrypto; Sealed Box mit AAD; Nachrichten mit 2 Byte Schlüssel-Version; Dokument-IDs für immer an Version 1 gebunden |
| Kopplung (Phase 2, gebaut) | QR `…/koppeln#r=…&pk=…` (neues Gerät zeigt) oder `#o=…&pk=…` (entsperrtes Gerät zeigt, neues braucht keine Anmeldung), 2 Min, einmalig, sechsstelliger Abgleichscode aus beiden Einmal-Schlüsseln; Sitzung per Better-Auth-Plugin `POST /api/auth/pairing/claim`; Abfragen je IP begrenzt |
| Freigabe neuer Mitglieder | Nur Besitzer-Geräte (Bearbeiter später), automatisch nach Prüfung des Einladungs-Nachweises |
| WebSocket-Auth | Einmal-Ticket (60 s) per `POST …/ticket`, gleich für Web und Tauri |
| Abo-Prüfung (Phase 4, gebaut) | `entitlement(db, userId)`: aktiv bei Status `active`/`trialing` oder `canceled` vor `current_period_end`; Beta-Zugang zählt als aktiv. Erzwungen in `canCreateSpace` (403 `subscription_required`), beim Erstellen von Einladungen und im `SpaceDO` beim Schreiben (`update` und `compact` werden abgelehnt, `{t:'error', code:'paused'}` bzw. 402; beim Verbinden `{t:'notice', kind:'paused'}`). Lesen, Aufholen und Beitreten bleiben frei. Besitzer ohne Abo → Bereich pausiert, nichts wird gelöscht. |
| Preis | 3 €/Monat oder 30 €/Jahr (Konstante `PRICES` in `src/account/billing.ts`; beim Zahlungsanbieter gleich anlegen). Empfehlung Anbieter: Polar (Merchant of Record) |
