import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { useCurrentVault } from './VaultSwitcher';
import { betaEnabled } from '@/sync/beta';
import { NAV, SETTINGS_PATH, lastSection, sectionFromSlug, setSettingsQuery, settingsPath, settingsReturn, useSettingsQuery } from './settingsNav';

/**
 * Einstellungen in der linken Seitenleiste (Desktop): Zurück, Suche und Bereiche. Die Leiste schiebt sich dafür
 * waagerecht von den Dokumenten hierher (siehe Sidebar), die Seite selbst zeigt nur noch den Bereich.
 */
export function SettingsSideNav() {
  const navigate = useNavigate();
  const location = useLocation();
  const query = useSettingsQuery();
  const vault = useCurrentVault();
  const slug = location.pathname.startsWith(`${SETTINGS_PATH}/`) ? location.pathname.slice(SETTINGS_PATH.length + 1) : undefined;
  const section = sectionFromSlug(slug) ?? lastSection();

  return (
    <nav className="side-settings" aria-label="Einstellungen">
      <button type="button" className="side-settings-back" onClick={() => navigate(settingsReturn())}>
        <Icon name="chevron" />
        Einstellungen
      </button>
      <label className="st-search side-settings-search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Einstellungen suchen"
          value={query}
          onChange={(e) => setSettingsQuery(e.target.value)}
          aria-label="Einstellungen durchsuchen"
         
        />
      </label>
      {NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'account' || betaEnabled()) })).map((g) => (
        <div key={g.label} className="st-navgroup">
          {g.label && <span className="st-navlabel">{g.label}</span>}
          {g.items.map((s) => (
            <button
              key={s.id}
              type="button"
              className="st-navitem"
              aria-current={!query && section === s.id ? 'page' : undefined}
             
              onClick={() => {
                setSettingsQuery('');
                navigate(settingsPath(s.id), { replace: true });
              }}
            >
              {s.id === 'vault' ? (
                <span className="side-settings-vault">
                  {vault.image ? <img className="side-vault-img" src={vault.image} alt="" /> : <span className="side-logo" aria-hidden="true" />}
                  <span>{vault.name}</span>
                </span>
              ) : (
                s.label
              )}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}
