import { useEffect, type ReactNode } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import type { LayoutContext } from '@/app/AppLayout';
import { OPERATOR, findPlaceholders, legalIsDraft } from './operator';
import '@/styles/legal.css';

/** Ein Wert aus `operator.ts`; Platzhalter werden hervorgehoben. */
export function Op({ value }: { value: string | null }) {
  if (!value) return null;
  return /\[[^\]]*eintragen[^\]]*\]/i.test(value) ? <span className="legal-ph">{value}</span> : <>{value}</>;
}

/** Rahmen für /impressum und /datenschutz: öffentlich, ohne Beta-Schalter, funktioniert offline (Teil der App). */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  useEffect(() => {
    document.title = `${title} – Mitschrift`;
  }, [title]);
  const draft = legalIsDraft();
  return (
    <div className="handbuch-screen">
      <div className="handbuch-main">
        <header className="handbuch-bar">
          <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
            <Icon name="menu" />
          </button>
        </header>
        <main className="handbuch-page legal-page">
          <h1 className="note-title handbuch-title">{title}</h1>
          {draft && (
            <p className="legal-draft" role="note">
              <strong>Entwurf.</strong> Die Angaben des Betreibers fehlen noch ({findPlaceholders(OPERATOR).length} Platzhalter, orange markiert). Dieser Hinweis verschwindet, sobald sie in <code>src/legal/operator.ts</code> eingetragen sind.
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
