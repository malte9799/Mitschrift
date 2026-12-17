import { Link } from 'react-router-dom';
import { isTauri } from '@/platform';
import { openExternal } from '@/platform/openExternal';
import { PROD_ORIGIN } from '@/sync/transport';

/** „Impressum · Datenschutz“ als Links, wo es keinen Router gibt (Dialoge), als Adresse im neuen Tab, sonst über `onNavigate`/Router. */
export function LegalLinks({ onNavigate, newTab = false }: { onNavigate?: (path: string) => void; newTab?: boolean }) {
  const item = (path: string, label: string) =>
    onNavigate ? (
      <a
        href={path}
        onClick={(e) => {
          e.preventDefault();
          onNavigate(path);
        }}
      >
        {label}
      </a>
    ) : newTab && isTauri ? (
      // App: ein neuer Tab ist dort nicht möglich – die Seite öffnet im System-Browser.
      <a
        href={PROD_ORIGIN + path}
        onClick={(e) => {
          e.preventDefault();
          void openExternal(PROD_ORIGIN + path);
        }}
      >
        {label}
      </a>
    ) : (
      <a href={path} {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {label}
      </a>
    );
  return (
    <span className="legal-links">
      {item('/impressum', 'Impressum')}
      {item('/datenschutz', 'Datenschutz')}
    </span>
  );
}

/** Kleine Fußzeile in der Seitenleiste (innerhalb des Routers). */
export function SidebarLegal() {
  return (
    <div className="side-legal">
      <Link to="/impressum">Impressum</Link>
      <Link to="/datenschutz">Datenschutz</Link>
    </div>
  );
}
