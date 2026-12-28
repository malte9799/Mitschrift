import { Link } from 'react-router-dom';
import { LegalPage, Op } from './LegalPage';
import { OPERATOR as o } from './operator';

/**
 * Datenschutzerklärung. Grundlage ist nur, was der Code tatsächlich tut (Inventar der ausgehenden Anfragen, siehe docs/sync-konzept.md, Abschnitt 6)
 * plus die Sync-Infrastruktur. Ändert sich eines davon (neuer Dienst, neuer Anbieter, Zahlungsanbieter), muss dieser Text mit.
 */
export function DatenschutzPage() {
  return (
    <LegalPage title="Datenschutzerklärung">
      <p>
        Kurz gesagt: <strong>Ohne Konto bleiben deine Notizen auf deinem Gerät.</strong> Wir bekommen sie nicht. Mit Konto und Sync liegen sie Ende-zu-Ende-verschlüsselt auf unserem Server, und wir können sie nicht lesen.
      </p>

      <h2>1. Verantwortlicher</h2>
      <p>
        <Op value={o.name} />, <Op value={o.street} />, <Op value={o.city} />, Deutschland. E-Mail: <Op value={o.email} />. Weitere Angaben im <Link to="/impressum">Impressum</Link>.
      </p>

      <h2>2. Die App aufrufen</h2>
      <p>
        Die Web-App ist eine statische Seite auf <strong>GitHub Pages</strong> (GitHub Inc., USA), erreichbar unter notes.maltee.dev. Die Domain läuft über einen <strong>Cloudflare</strong>-Proxy (Cloudflare, Inc., USA), der auch die Sync-Schnittstelle (<code>/api</code>)
        ausliefert. Beim Aufruf verarbeiten beide technisch bedingt deine IP-Adresse, Datum und Uhrzeit, die angefragte Adresse, den Browsertyp und Server-Logdaten. Wir selbst werten das nicht aus. Wie lange GitHub und Cloudflare ihre Logs aufbewahren, richtet sich nach deren
        Angaben.
      </p>
      <p>
        Rechtsgrundlage: berechtigtes Interesse an einem sicheren und stabilen Betrieb (Art. 6 Abs. 1 lit. f DSGVO). Die Desktop-App (Tauri) lädt die Oberfläche nicht aus dem Netz, sie liegt auf deinem Rechner.
      </p>

      <h2>3. Was auf deinem Gerät gespeichert wird</h2>
      <ul>
        <li>Deine Notizen, Einstellungen und Dateien liegen im Browser-Speicher (IndexedDB, localStorage) bzw. in dem Ordner, den du in der App wählst. Das bleibt auf deinem Gerät.</li>
        <li>Die App legt sich per Service Worker in den Browser-Cache, damit sie offline läuft.</li>
        <li>
          <strong>Keine Cookies</strong>, außer für die Anmeldung beim Sync: ein Sitzungs-Cookie (<code>better-auth.session_token</code>), das nötig ist, um dich eingeloggt zu halten. Meldest du dich mit einem Passkey an oder legst einen an, kommt für höchstens 5 Minuten ein zweites, signiertes Cookie dazu (<code>better-auth-passkey</code>, HttpOnly); es verweist auf eine kurzlebige Anfrage auf unserem Server und verschwindet danach. In der Desktop-App (seit Version 0.8.0) liegt stattdessen ein Anmelde-Token im Schlüsselbund deines Systems (auf dem Mac in einer nur für dein Benutzerkonto lesbaren Datei im App-Ordner), nicht im lokalen Speicher der App.
        </li>
        <li>
          Im lokalen Speicher steht der Eintrag <code>mitschrift:has-account</code>. Er vermerkt nur, dass auf diesem Gerät schon einmal ein Konto genutzt wurde. Ohne ihn fragt die App beim Start den Server gar nicht erst an.
        </li>
        <li>Mit Konto liegen zusätzlich verschlüsselte Schlüssel in der IndexedDB deines Geräts.</li>
      </ul>
      <p>Rechtsgrundlage für das Speichern auf deinem Gerät: technisch erforderlich für die von dir genutzte Funktion (§ 25 Abs. 2 Nr. 2 TDDDG).</p>

      <h2>4. Was die App sonst noch aufruft</h2>
      <p>Keine Werbung, kein Tracking, keine Analyse, keine Schriften von Drittanbietern (Schriften und Excalidraw-Dateien liefern wir selbst aus). Verbindungen nach außen gibt es nur in diesen Fällen:</p>
      <table>
        <thead>
          <tr>
            <th>Wann</th>
            <th>Wohin</th>
            <th>Was geht raus</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Du meldest dich an oder nutzt den Sync</td>
            <td>unser Server (Cloudflare Workers)</td>
            <td>siehe Abschnitt 5</td>
          </tr>
          <tr>
            <td>Du fügst in einer Notiz ein Bild oder einen Link zu YouTube, Vimeo, Spotify oder Ähnlichem ein</td>
            <td>der jeweilige Anbieter (Videos über youtube-nocookie.com, player.vimeo.com, open.spotify.com; Bilder von der Adresse, die du eingefügt hast)</td>
            <td>IP-Adresse und Browserdaten, sobald die Notiz angezeigt wird; wir sind daran nicht beteiligt</td>
          </tr>
          <tr>
            <td>Du öffnest „Installieren“ → Desktop-App</td>
            <td>api.github.com</td>
            <td>IP-Adresse, um die neueste Version zu zeigen</td>
          </tr>
          <tr>
            <td>Du fügst im Whiteboard eine Bibliothek ein</td>
            <td>libraries.excalidraw.com</td>
            <td>IP-Adresse, Adresse der Bibliothek</td>
          </tr>
          <tr>
            <td>Du klickst „Fehler melden“</td>
            <td>github.com (neues Issue im Browser)</td>
            <td>Nichts, bis du es dort selbst abschickst; dann gilt GitHubs Datenschutz</td>
          </tr>
          <tr>
            <td>Desktop-App: beim Start</td>
            <td>github.com (Update-Prüfung)</td>
            <td>IP-Adresse, App-Version und Betriebssystem (wie bei jedem Abruf der Update-Datei)</td>
          </tr>
          <tr>
            <td>Desktop-App, nur wenn du es unter „Verbindungen“ einschaltest</td>
            <td>Anthropic oder OpenAI (KI), api.github.com, deine Kalender-Feeds; Ollama und Anki laufen auf deinem Rechner</td>
            <td>Mit deinem eigenen Schlüssel bzw. Token: die Notizinhalte, die du der KI gibst (beim Assistenten: die offene Notiz mit Anhängen und passende Ausschnitte anderer Notizen), bzw. die GitHub-Abfrage. Das läuft direkt zwischen dir und dem Anbieter, nicht über uns. Die Zugangsdaten liegen im Schlüsselbund deines Systems (auf dem Mac in einer nur für dein Benutzerkonto lesbaren Datei).</td>
          </tr>
        </tbody>
      </table>
      <p>
        Die Desktop-App öffnet außerdem einen Port nur auf deinem eigenen Rechner (127.0.0.1), über den KI-Agenten, die du selbst einrichtest, auf deine Notizen zugreifen können. Das verlässt dein Gerät nicht.
      </p>
      <p>
        <strong>Reichweitenmessung:</strong> Wir verwenden keine. Cloudflare kann auf Wunsch eine Analyse („Web Analytics“) automatisch in Seiten einfügen. Das ist bei uns nicht gewollt; die Sicherheitsrichtlinie der App (CSP) würde das Skript ohnehin blockieren.
      </p>

      <h2>5. Konto und Sync (freiwillig)</h2>
      <p>Konto und Sync sind optional. Wenn du dich anmeldest, verarbeiten wir:</p>
      <ul>
        <li>
          <strong>Konto:</strong> E-Mail-Adresse, Anzeigename, Zeitpunkte, Anmeldeweg (E-Mail-Code, Passkey, bei Bedarf Google, Apple, GitHub oder Microsoft; dann erhalten wir von dort E-Mail-Adresse, Namen und die Adresse des Profilbilds, siehe Abschnitt 6).
        </li>
        <li>
          <strong>Passkeys zum Anmelden:</strong> Legst du einen an, speichern wir je Passkey den öffentlichen Schlüssel, die Kennung (Credential-ID), den Namen, den du ihm gibst, einen Signaturzähler, die Geräteart, ob er gesichert (synchronisiert) ist, die Übertragungswege (z. B. USB oder Bluetooth), die AAGUID (sie verrät das Modell bzw. den Anbieter des Passkeys, etwa einen Passwort-Manager) und den Zeitpunkt. <strong>Biometrische Daten erreichen uns nie</strong>: Fingerabdruck oder Gesicht prüft dein Gerät, wir bekommen nur das Ergebnis. Der Passkey bleibt, bis du ihn entfernst oder dein Konto löschst. Beim Anlegen und Anmelden liegt außerdem für 5 Minuten eine zufällige Prüfaufgabe (Challenge) in unserer Datenbank. Davon getrennt sind die Entsperr-Passkeys für die Verschlüsselung: Dort kann ein Passkey zusätzlich einen „verpackten“ Schlüssel halten, den der Server nicht öffnen kann.
        </li>
        <li>
          <strong>Sitzungen:</strong> je Gerät ein Eintrag mit Ablaufzeit, IP-Adresse und Browsertyp, damit du deine Geräte siehst und abmelden kannst.
        </li>
        <li>
          <strong>Anmelde-E-Mails:</strong> Ein Code geht per E-Mail über den Dienst <strong>Resend</strong> (US-Unternehmen) an deine Adresse. Änderst du die E-Mail-Adresse, geht erst ein Code an die bisherige, dann einer an die neue Adresse. Wenn du einen Passkey zum Anmelden hinzufügst, schicken wir dir eine Hinweis-Mail mit dem Zeitpunkt und dem Rat, ihn zu entfernen, falls du das nicht warst. Zur Missbrauchsabwehr zählen wir: Code-Anfragen (mindestens 45 Sekunden Abstand, höchstens 3 je 10 Minuten für dieselbe Adresse von derselben IP, 10 pro Stunde je Adresse, 20 pro Stunde je IP), Eingaben von Codes (je Adresse, je Adresse und IP, je IP), Passkey-Anmeldungen je IP sowie die Anfragen der Desktop-App-Anmeldung je IP bzw. Konto. IPv6-Adressen kürzen wir dabei auf ihr /64-Präfix (den Teil, der meist einem ganzen Anschluss gehört). Diese Zähler löschen wir spätestens nach 24 Stunden.
        </li>
        <li>
          <strong>Geräte koppeln und entsperren:</strong> kurzlebige Anfragen (2 Minuten gültig) mit Browsertyp und grobem Ort (Stadt/Land laut Cloudflare), damit du erkennst, welches Gerät fragt.
        </li>
        <li>
          <strong>Anmeldung der Desktop-App über den Browser:</strong> Die App öffnet notes.maltee.dev im Browser deines Systems. Die kurzlebige Anfrage (3 Minuten gültig) speichert einen Prüfwert (Hash eines Geheimnisses, das nur die App kennt), eine grobe Gerätebezeichnung (System und Browser aus dem User-Agent), das Land laut Cloudflare und, nachdem du im Browser bestätigt hast, die Konto-Kennung und den Hash des Einmal-Codes. Keine IP-Adresse. Sie wird etwa eine Stunde nach Ablauf gelöscht.
        </li>
        <li>
          <strong>Cloud-Kopien deiner Vaults:</strong> welche Cloud-Kopien (Sync) es gibt, wem sie gehören und mit welcher Rolle, Zeitpunkte. Die Namen deiner Vaults sind verschlüsselt; der Server sieht sie nicht. Einladungen zu Vaults (Teams kommen später) speichern wir nur als Prüfwert.
        </li>
        <li>
          <strong>Abo:</strong> Status, Plan, Laufzeit und die Kennungen deines Abos bei unserem Zahlungsanbieter (Abschnitt 8).
        </li>
      </ul>
      <h3>Was der Server sehen kann und was nicht</h3>
      <p>
        Deine Notizen werden auf deinem Gerät verschlüsselt, bevor sie hochgeladen werden. Die Schlüssel kennt nur du: Der Server speichert sie nur „verpackt“ und kann sie nicht öffnen. Er sieht trotzdem: deine E-Mail-Adresse, welche Cloud-Kopien (Vaults mit Sync) es gibt und wem sie gehören, Anzahl und Größe der verschlüsselten Datenpakete und deren Zeitpunkte.
        <strong> Er sieht keine Titel, Tags, Inhalte oder Dateinamen.</strong> Das heißt auch: Verlierst du alle Geräte und den Wiederherstellungsschlüssel, können wir die Daten nicht retten.
      </p>
      <p>Rechtsgrundlage: Vertrag bzw. vorvertragliche Maßnahmen (Art. 6 Abs. 1 lit. b DSGVO) für Konto und Sync; Sicherheit und Missbrauchsabwehr (Art. 6 Abs. 1 lit. f DSGVO) für Sitzungen und Zähler.</p>

      <h3>Teilen (Notizen und Ordner, Einladungen und Links)</h3>
      <p>
        Mit einem Abo kannst du eine Notiz oder einen Ordner (eine Notiz mit allen Unterseiten) teilen, in jedem Vault, auch ohne Sync: Du lädst Personen per E-Mail-Adresse ein (zum Lesen oder Bearbeiten) und/oder gibst einen Link frei. Wer über einen Link öffnet, braucht <strong>kein Konto</strong>. Auch das ist Ende-zu-Ende-verschlüsselt: Der Schlüssel steht nur im Link hinter dem „#“, dieser Teil wird vom Browser nie an einen Server geschickt. Wir
        können die geteilte Notiz nicht lesen. Der Server sieht, <strong>dass</strong> eine Freigabe deines Kontos existiert (mit Zufalls-Kennung, ob Notiz oder Ordner und wie sie zugänglich ist), wann sie erstellt oder widerrufen wurde, wie groß die verschlüsselten Daten sind und wann sich etwas geändert hat. Bei Bearbeiten-Links prüft der Server ein
        Schreib-Geheimnis, das beim Verbinden kurz bei ihm ankommt; gespeichert wird nur dessen Prüfwert (Hash), nie das Geheimnis selbst. Das Geheimnis erlaubt kein Entschlüsseln.
      </p>
      <p>
        <strong>Eingeladene Personen:</strong> Wenn du jemanden einlädst, verarbeiten wir <strong>deren E-Mail-Adresse</strong> (und, falls sie ein Konto hat, den Namen und den öffentlichen Schlüssel), um die Einladung zuzuordnen und den Freigabe-Schlüssel für deren Konto zu verpacken. Die Adresse liegt, solange die Freigabe besteht, bei uns (Rolle, Status, Zeitpunkt). Du als Besitzer siehst sie in der Personenliste; die eingeladene Person sieht unter „Mit mir geteilt“ deinen Namen und deine E-Mail-Adresse, nicht ihre eigene. Beim ersten Einladen schicken wir der Person über <strong>Resend</strong> eine einzelne E-Mail mit dem Hinweis, dass dein Name etwas geteilt hat (hat sie noch kein Konto, mit dem Hinweis, dass sie ein kostenloses anlegen kann); die E-Mail enthält <strong>weder Inhalt noch Schlüssel</strong>. Damit niemand mit Einladungen Mails an Fremde verschickt, begrenzen wir die Mails je Empfänger und Freigabe; die Zähler speichern nur Prüfwerte (Hashes) der Adressen, nicht die Adressen selbst, und werden spätestens nach 24 Stunden gelöscht. Rechtsgrundlage: dein Vertrag mit uns und die berechtigten Interessen der Zusammenarbeit (Art. 6 Abs. 1 lit. b, f DSGVO). Entfernst du eine Person oder beendest die Freigabe, löschen wir die Zeile sofort; dein Konto zu löschen entfernt alle deine Freigaben samt Einladungen.
      </p>
      <p>
        <strong>Besucher ohne Konto:</strong> Beim Öffnen eines Links verarbeitet der Server die IP-Adresse des Besuchers, um Anfragen je Adresse zu begrenzen (Missbrauchsabwehr, Art. 6 Abs. 1 lit. f DSGVO). Dieser Zähler wird spätestens nach 24 Stunden gelöscht. Wir setzen keine Cookies und speichern die geteilte Notiz nicht im Browser des Besuchers. Der Gast-Name bei Bearbeiten-Links (frei wählbar) liegt nur in dessen
        Browser (lokaler Speicher) und erscheint für andere Bearbeiter am Cursor.
      </p>
      <p>
        <strong>Widerruf und Löschen:</strong> Du kannst jeden Link jederzeit widerrufen; er funktioniert dann sofort nicht mehr, der Server löscht den Inhalt der Freigabe, und die Zeile mit Kennung und Zeitpunkten bleibt noch bis zu 30 Tage stehen (damit Besucher „widerrufen“ statt „unbekannt“ sehen), danach entfernt sie der tägliche Aufräum-Lauf. Löschst du dein Konto, verschwinden alle deine Freigaben mit. Endet dein Abo, ist eine Freigabe pausiert (lesbar, nicht änderbar) und wird nach 90 Tagen samt den Personen gelöscht, zusammen mit deinen Cloud-Kopien; etwa 14 Tage vorher schreiben wir dir eine E-Mail. Die Kennung einer beendeten Freigabe bleibt als „Grabstein“ stehen, damit sie nie wieder vergeben wird.
      </p>

      <h2>6. Empfänger und Orte der Verarbeitung</h2>
      <ul>
        <li>
          <strong>Cloudflare</strong> (Proxy, Workers, D1-Datenbank in Westeuropa, Durable Objects mit EU-Jurisdiktion): Die gespeicherten Daten liegen in der EU. Die Anfragen laufen über das weltweite Netz von Cloudflare und werden dort kurz verarbeitet.
        </li>
        <li>
          <strong>Resend</strong>: Versand der Anmelde- und Wechsel-Codes, der Hinweis-Mail zu neuen Passkeys (deine Adresse, Text mit Zeitpunkt) und der Einladungs-E-Mails beim Teilen (Adresse der eingeladenen Person, Name der einladenden Person; kein Inhalt).
        </li>
        <li>
          <strong>Google, Apple, GitHub, Microsoft</strong> (nur, wenn du dich damit anmeldest; derzeit noch nicht eingerichtet): Du meldest dich dann beim Anbieter an, der deine Daten dort als eigener Verantwortlicher nach seiner Datenschutzerklärung verarbeitet. Wir erhalten E-Mail-Adresse, Namen, ob der Anbieter die Adresse als bestätigt meldet, und, falls vorhanden, die Adresse des Profilbilds. Zugriffs-, Aktualisierungs- und ID-Token des Anbieters speichern wir nicht (wir rufen seine Schnittstellen auch nie auf); gespeichert bleibt nur, dass dein Konto mit diesem Anbieter verknüpft ist.
        </li>
        <li>
          <strong>GitHub</strong>: Hosting der Web-App, Downloads und Updates der Desktop-App.
        </li>
        <li>
          <strong>Polar</strong>: Verkäufer und Zahlungsabwicklung bei einem Abo (Abschnitt 8).
        </li>
      </ul>
      <p>
        Cloudflare, Resend, GitHub und Polar sind US-Unternehmen. Eine Übermittlung in die USA stützen die Anbieter nach eigenen Angaben auf das EU-US Data Privacy Framework (Angemessenheitsbeschluss der EU-Kommission) und/oder auf EU-Standardvertragsklauseln. Wir verlassen uns auf diese Angaben und prüfen sie vor
        dem Start des Dienstes erneut. Mit den Anbietern bestehen oder werden Verträge zur Auftragsverarbeitung geschlossen (Art. 28 DSGVO), soweit sie für uns Daten verarbeiten.
      </p>

      <h2>7. Wie lange wir Daten speichern</h2>
      <ul>
        <li>Ein Aufräum-Lauf auf unserem Server läuft täglich (nachts) und löscht, was unten als abgelaufen genannt ist. Bis dahin können abgelaufene Zeilen noch bis zu einem Tag liegen bleiben; sie sind aber nicht mehr nutzbar.</li>
        <li>Anmeldecodes, E-Mail-Wechsel (beide mit deiner Adresse) und Passkey-Prüfaufgaben: 5 Minuten gültig, danach spätestens beim nächsten Lauf gelöscht.</li>
        <li>Passkeys zum Anmelden: bis du sie entfernst (Einstellungen → Konto) oder dein Konto löschst.</li>
        <li>Sitzungen: gültig für 7 Tage ab der letzten Nutzung (Standardwert der Anmelde-Bibliothek); du kannst sie jederzeit unter Einstellungen → Konto beenden. Abgelaufene Sitzungen löschen wir beim nächsten Lauf.</li>
        <li>Kopplungs- und Entsperr-Anfragen (2 Minuten gültig), Anfragen zur App-Anmeldung über den Browser (3 Minuten gültig), Einladungen zu Vaults (7 Tage gültig) und Verbindungs-Tickets: nach Ablauf beim nächsten Lauf (Kopplungen, Entsperr-Anfragen und App-Anmeldungen etwa eine Stunde nach Ablauf). Eine abgelaufene Einladung bleibt nur so lange liegen, wie noch jemand auf die Schlüssel-Freigabe wartet; danach wird sie gelöscht. Einladungen zum Teilen (Notiz oder Ordner) laufen nicht ab; sie bleiben, bis du die Person entfernst oder die Freigabe beendest.</li>
        <li>Zähler zur Missbrauchsabwehr (mit IP-Adresse bzw. E-Mail-Adresse im Schlüssel, auch für Besucher von Link-Freigaben): spätestens 24 Stunden, gelöscht beim nächsten Lauf.</li>
        <li>Konto, Cloud-Kopien und Verschlüsseltes: bis du löschst. Unter Einstellungen → Konto → „Konto löschen“ entfernen wir sofort alle Zeilen zu deinem Konto und die Daten deiner eigenen Cloud-Kopien und Freigaben.</li>
        <li>
          Endet ein Abo, wird nichts sofort gelöscht: Deine Cloud-Kopien sind pausiert, bleiben aber 90 Tage lesbar erhalten. Danach löscht der tägliche Lauf sie vollständig (verschlüsselte Inhalte, Schlüssel, Einladungen); dein Konto bleibt bestehen. Etwa 14 Tage vorher schreiben wir dir eine E-Mail. Schließt du vorher wieder ein Abo ab, bleibt alles erhalten. Beta-Zugänge laufen nicht von selbst
          ab. Pro Lauf löschen wir eine begrenzte Zahl von Cloud-Kopien; bei sehr vielen auf einmal kann sich die Löschung um einige Tage verschieben.
        </li>
        <li>Zahlungsereignisse, die der Zahlungsanbieter an uns meldet (nur Kennung, Anbieter, Zeitpunkt): 90 Tage.</li>
        <li>
          Sicherungen: Cloudflare hält für die D1-Datenbank Wiederherstellungspunkte vor („Time Travel“, laut Cloudflare bis zu 30 Tage); für die Durable Objects kann Cloudflare ebenfalls kurzzeitig Wiederherstellungspunkte vorhalten. Gelöschte Daten können deshalb noch bis zum Ablauf dieser Fristen in Sicherungen von Cloudflare liegen; wir greifen darauf nicht zu und stellen daraus nichts wieder her.
        </li>
        <li>Rechnungs- und Zahlungsdaten: soweit gesetzliche Aufbewahrungspflichten gelten (Abschnitt 8).</li>
      </ul>

      <h2>8. Zahlungen</h2>
      <p>
        Ein Abo für Konto und Sync bezahlst du über <strong>Polar</strong> (Polar Software, Inc., USA). Polar ist dabei der Verkäufer (Merchant of Record): Du schließt den Kauf mit Polar ab, und Polar verarbeitet deine Zahlungsdaten, Rechnungsadresse und E-Mail-Adresse
        als eigener Verantwortlicher; seine Datenschutzerklärung steht auf polar.sh/legal/privacy. Wir geben Polar nur deine Konto-Kennung und E-Mail-Adresse mit, damit der Kauf deinem Konto zugeordnet wird und du im Kundenportal dein Abo verwalten kannst.
      </p>
      <p>
        Von Polar erhalten wir nur Status, Plan, Laufzeitende und Kennungen deines Abos, keine Zahlungs- oder Adressdaten. Die Zahlungsmeldungen (nur Kennung, Anbieter, Zeitpunkt) löschen wir nach 90 Tagen (Abschnitt 7).
        Rechtsgrundlage: Vertrag (Art. 6 Abs. 1 lit. b DSGVO). Polar ist ein US-Unternehmen; für die Übermittlung in die USA gilt der Hinweis in Abschnitt 6 entsprechend.
      </p>

      <h2>9. Deine Rechte</h2>
      <p>
        Du hast das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen Verarbeitung auf Grundlage berechtigter Interessen (Art. 21 DSGVO). Dein Backup in den
        Einstellungen exportiert deine Notizen; das Konto löschst du selbst. Für alles andere schreib an <Op value={o.email} />.
      </p>
      <p>
        Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, z. B. bei: <Op value={o.authority} />.
      </p>
      <p>Die Angabe der E-Mail-Adresse ist nur nötig, wenn du ein Konto willst; ohne sie nutzt du Mitschrift lokal wie gewohnt. Automatisierte Entscheidungen oder Profiling gibt es nicht.</p>

      <h2>10. Änderungen</h2>
      <p>Wenn sich am Dienst etwas ändert (z. B. ein weiterer Anbieter dazukommt), passen wir diese Erklärung an.</p>
    </LegalPage>
  );
}
