import { openKeyDialog } from './keyDialogStore';
import { useKeyState } from './keyState';
import { PasskeySettings } from './PasskeyViews';

/**
 * Einstellungen → Konto → Entsperr-Wege: Alles, womit sich ein neues Gerät (oder ein Gerät nach Verlust) entsperren lässt, an einer Stelle:
 * Freigabe auf einem anderen Gerät, Passkeys und der Wiederherstellungsschlüssel (der immer da ist, ab dem Einrichten).
 */
export function SecuritySettings() {
  const keyState = useKeyState();
  if (keyState === 'setup') {
    return (
      <div style={{ display: 'grid', gap: 8, maxWidth: 460 }}>
        <span className="mb-settings-value">Die Verschlüsselung ist noch nicht eingerichtet. Beim Einrichten entsteht der Wiederherstellungsschlüssel.</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('setup')}>
            Verschlüsselung einrichten
          </button>
        </span>
      </div>
    );
  }
  if (keyState !== 'ready') {
    return (
      <div style={{ display: 'grid', gap: 8, maxWidth: 460 }}>
        <span className="mb-settings-value">Dieses Gerät ist gesperrt. Entsperre es, um die Entsperr-Wege zu verwalten.</span>
        <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('unlock')}>
            Entsperren
          </button>
          <button type="button" className="b-btn" onClick={() => openKeyDialog('recovery')}>
            Mit Wiederherstellungsschlüssel entsperren
          </button>
        </span>
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 460 }} aria-label="Entsperr-Wege">
      <div style={{ display: 'grid', gap: 6 }} aria-label="Wiederherstellungsschlüssel">
        <span>Wiederherstellungsschlüssel</span>
        <span className="mb-settings-value">Eingerichtet. Er ist der Weg zurück, wenn alle Geräte weg sind. Wir kennen ihn nicht und können ihn nicht wiederherstellen. Ein neuer Schlüssel macht den alten sofort ungültig; deine Notizen und Bereiche bleiben unverändert.</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={() => openKeyDialog('regenerate')}>
            Neu erzeugen
          </button>
        </span>
      </div>
      <div style={{ display: 'grid', gap: 6 }} aria-label="Anderes Gerät">
        <span>Freigabe auf einem anderen Gerät</span>
        <span className="mb-settings-value">Ein entsperrtes Gerät gibt ein neues frei (per Bestätigung oder QR-Code).</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={() => openKeyDialog('approve')}>
            Neues Gerät hinzufügen
          </button>
        </span>
      </div>
      <PasskeySettings />
    </div>
  );
}
