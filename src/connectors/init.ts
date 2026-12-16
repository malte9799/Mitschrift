/** Beim Start der App: Agenten-Zugriff wieder einschalten und Kalender-Abos auffrischen. */
import { getConfig } from './config';
import { startMcp } from './mcp';
import { syncFeeds } from './ical';

let started = false;

export function initConnectors() {
  if (started) return;
  started = true;
  if (getConfig().mcpEnabled) startMcp().catch((err) => console.error('Mitschrift: Agenten-Zugriff nicht gestartet', err));
  const sync = () => syncFeeds().catch((err) => console.warn('Mitschrift: Kalender nicht abgerufen', err));
  void sync();
  setInterval(sync, 30 * 60_000);
}
