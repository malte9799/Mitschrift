import { useEffect } from 'react';
import { Link, Navigate, useOutletContext, useParams } from 'react-router-dom';
import type { LayoutContext } from './AppLayout';
import { ancestorsOf, getHandbuchPage, neighboursOf, pageIds } from './handbuch/registry';
import { handbuchHref } from './handbuch/blocks';
import { HandbuchNav } from './handbuch/HandbuchNav';
import { HandbuchContent } from './handbuch/HandbuchContent';
import { Icon } from '@/ui/Icon';
import { Cover } from './handbuch/art';
import { SECTIONS } from './handbuch/sections';

/**
 * `/handbuch` und `/handbuch/:key`: statische Hilfeseiten – bewusst keine echten Notizen (siehe
 * `handbuch/registry.ts`). Der Text ist zum Ausprobieren bearbeitbar, Änderungen sind markiert und werden
 * nicht gespeichert (siehe `HandbuchContent`).
 */
export function HandbuchPage() {
  const { key = 'main' } = useParams<{ key: string }>();
  const page = getHandbuchPage(key);
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();

  useEffect(() => {
    document.title = page ? `${page.title} – Mitschrift` : 'Handbuch – Mitschrift';
  }, [page]);

  if (!page) return <Navigate to="/handbuch" replace />;

  const crumbs = ancestorsOf(page.key);
  const { prev, next } = neighboursOf(page.key);
  const hrefOf = (key: string, parent: string | null) => (parent === null ? '/handbuch' : handbuchHref(key));
  const section = page.section ? SECTIONS[page.section] : undefined;

  return (
    <div className="handbuch-screen">
      <HandbuchNav />
      <div className="handbuch-main">
        <header className="handbuch-bar">
          <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
            <Icon name="menu" />
          </button>
          {crumbs.length > 0 && (
            <nav className="note-crumbs" aria-label="Pfad">
              {crumbs.map((c) => (
                <span key={c.key} className="note-crumb">
                  <Link to={handbuchHref(c.key)}>{c.title}</Link>
                  <Icon name="chevron" />
                </span>
              ))}
            </nav>
          )}
        </header>
        <main className="handbuch-page">
          <article className="handbuch-sheet" data-tone={section?.tone ?? 'blue'}>
            <div className="handbuch-hero">
              <Cover name={page.art ?? 'start'} />
            </div>
            {section && <p className="handbuch-kicker">{section.title}</p>}
            <h1 className="note-title handbuch-title">{page.title}</h1>
            {page.blurb && <p className="handbuch-blurb">{page.blurb}</p>}
            <HandbuchContent key={page.key} doc={page.doc(pageIds)} />
          </article>
          {(prev || next) && (
            <nav className="handbuch-pager" aria-label="Weiterblättern">
              {prev ? (
                <Link className="handbuch-pager-link is-prev" to={hrefOf(prev.key, prev.parent)}>
                  <small>Zurück</small>
                  {prev.title}
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link className="handbuch-pager-link is-next" to={hrefOf(next.key, next.parent)}>
                  <small>Weiter</small>
                  {next.title}
                </Link>
              )}
            </nav>
          )}
        </main>
      </div>
    </div>
  );
}
