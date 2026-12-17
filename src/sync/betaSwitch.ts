import { setBeta } from './beta';
import { stopSync } from './index';

/**
 * Schalter „Sync (experimentell)“ in den Einstellungen. Aus: Engine sauber anhalten (Notizen, Konto und Schlüssel bleiben),
 * Schalter speichern, neu laden – Routen und Konto-Oberfläche hängen am Schalter und werden beim Start gebaut.
 * An: speichern, neu laden; der Sync nimmt mit dem vorhandenen Stand wieder auf.
 */
export function switchSync(on: boolean, deps: { stop?: () => void; reload?: () => void } = {}) {
  if (!on) (deps.stop ?? stopSync)();
  setBeta(on);
  (deps.reload ?? (() => location.reload()))();
}
