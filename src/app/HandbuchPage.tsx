import { useCallback, useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Link, Navigate, useOutletContext, useParams } from 'react-router-dom';
import type { LayoutContext } from './AppLayout';
import { ancestorsOf, getHandbuchPage, neighboursOf, pageIds } from './handbuch/registry';
import { handbuchHref } from './handbuch/blocks';
import { HandbuchNav } from './handbuch/HandbuchNav';
import { HandbuchContent } from './handbuch/HandbuchContent';
import { Icon } from '@/ui/Icon';
import { Cover } from './handbuch/art';
import { SECTIONS } from './handbuch/sections';
import { HANDBUCH_DEMO_EVENT } from './handbuch/tryIt';
import { HandbuchCards, HandbuchFigure } from './handbuch/nodes';
import { Presentation } from './Presentation';
import type { Note } from '@/storage';
import type { PMNode } from '@/export/model';

/**
 * `/handbuch` und `/handbuch/:key`: statische Hilfeseiten – bewusst keine echten Notizen (siehe
 * `handbuch/registry.ts`). Sie verhalten sich wie eine Notiz, gespeichert wird aber nichts (siehe `HandbuchContent`).
 * Eine Kopfleiste mit Modus-Wechsel gibt es hier nicht: Seiten mit `demo` bekommen stattdessen einen eigenen Knopf,
 * und `tryIt`-Blöcke im Text lösen dasselbe aus (Ereignis {@link HANDBUCH_DEMO_EVENT}).
 */

/** Auf Folien gehören Erklärbilder und Themenkarten, aber keine „Ausprobieren“-Knöpfe. */
const presentExtensions = [HandbuchCards, HandbuchFigure];
const withoutTryButtons = (doc: PMNode): PMNode => ({ ...doc, content: doc.content?.filter((n) => n.type !== 'hbTry') });

export function HandbuchPage() {
  const { key = 'main' } = useParams<{ key: string }>();
  const page = getHandbuchPage(key);
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();

  // Lernmodus und Präsentation gelten nur für die aktuelle Seite.
  const [learnKey, setLearnKey] = useState<string | null>(null);
  const learning = learnKey === key;
  const [presenting, setPresenting] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const onEditor = useCallback((ed: Editor | null) => setEditor(ed), []);
  useEffect(() => {
    setLearnKey(null);
    setPresenting(false);
  }, [key]);

  // Den Editor loslassen, sonst landen die Pfeiltasten im Text statt in der Präsentation.
  const present = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    setPresenting(true);
  }, []);

  useEffect(() => {
    const onDemo = (e: Event) => {
      const demo = (e as CustomEvent<string>).detail;
      if (demo === 'learn') setLearnKey((cur) => (cur === key ? null : key));
      else if (demo === 'present') present();
    };
    window.addEventListener(HANDBUCH_DEMO_EVENT, onDemo);
    return () => window.removeEventListener(HANDBUCH_DEMO_EVENT, onDemo);
  }, [key, present]);

  useEffect(() => {
    document.title = page ? `${page.title} – Mitschrift` : 'Handbuch – Mitschrift';
  }, [page]);

  if (!page) return <Navigate to="/handbuch" replace />;

  // Die Startseite steht links in der Navigation – im Pfad nur echte Elternseiten, sonst der Bereich.
  const crumbs = ancestorsOf(page.key).filter((c) => c.parent !== null);
  const { prev, next } = neighboursOf(page.key);
  const hrefOf = (key: string, parent: string | null) => (parent === null ? '/handbuch' : handbuchHref(key));
  const section = page.section ? SECTIONS[page.section] : undefined;

  return (
    <div className="handbuch-screen">
      {presenting && editor && (
        <Presentation
          note={{ id: `handbuch-${page.key}`, title: page.title, content: '', folder: null, tags: [], starred: false, createdAt: 0, updatedAt: Date.now() } satisfies Note}
          doc={withoutTryButtons(editor.getJSON() as PMNode)}
          extensions={presentExtensions}
          startAt={0}
          onClose={() => setPresenting(false)}
        />
      )}
      <HandbuchNav />
      <div className="handbuch-main">
        <main className="handbuch-page">
          <article className="handbuch-sheet" data-tone={section?.tone ?? 'blue'}>
            <div className="handbuch-hero">
              <Cover name={page.art ?? 'start'} />
            </div>
            {page.demo && (
              // Höhe 0 und sticky: steht neben dem Pfad und bleibt beim Scrollen oben sichtbar.
              <div className="handbuch-demo-dock">
                {page.demo === 'learn' && (
                  <button type="button" className={`handbuch-learn${learning ? ' active' : ''}`} aria-pressed={learning} onClick={() => setLearnKey(learning ? null : key)}>
                    <Icon name={learning ? 'pencil' : 'play'} />
                    {learning ? 'Zurück zum Lesen' : 'Lernmodus ausprobieren'}
                  </button>
                )}
                {page.demo === 'present' && (
                  <button type="button" className="handbuch-learn" disabled={!editor} onClick={present}>
                    <Icon name="present" />
                    Diese Seite präsentieren
                  </button>
                )}
              </div>
            )}
            <div className="handbuch-kicker-row">
              {/* Nur schmal sichtbar: dort gibt es sonst keinen Weg zur Seitenleiste. */}
              <button type="button" className="icon-btn handbuch-menu" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
                <Icon name="menu" />
              </button>
              {crumbs.length > 0 ? (
                <nav className="handbuch-kicker" aria-label="Pfad">
                  {crumbs.map((c) => (
                    <span key={c.key}>
                      <Link to={hrefOf(c.key, c.parent)}>{c.title}</Link>
                      <Icon name="chevron" />
                    </span>
                  ))}
                </nav>
              ) : (
                section && <p className="handbuch-kicker">{section.title}</p>
              )}
            </div>
            <h1 className="note-title handbuch-title">{page.title}</h1>
            {page.blurb && <p className="handbuch-blurb">{page.blurb}</p>}
            <HandbuchContent key={page.key} doc={page.doc(pageIds)} learning={learning} sideNotes={page.sideNotes} onEditor={onEditor} />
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
