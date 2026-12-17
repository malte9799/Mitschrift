import { Link } from 'react-router-dom';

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
