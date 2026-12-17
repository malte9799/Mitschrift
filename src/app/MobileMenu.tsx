import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import type { PaletteCommand } from './paletteStore';
import type { MenuEntry } from './MenuBar';

type Item = Exclude<MenuEntry, { type: 'separator' }>;
const isItem = (e: MenuEntry): e is Item => e.type !== 'separator';

/** Abschnitt des Handy-Menüs: optionale Überschrift und Einträge (Untermenüs öffnen sich Schritt für Schritt). */
export interface MobileSection {
  title?: string;
  items: MenuEntry[];
}

interface Level {
  title: string;
  items: MenuEntry[];
}

/**
 * Menü für schmale Bildschirme: statt einer waagerecht scrollenden Leiste ein Knopf, der ein Blatt von unten
 * öffnet. Oben die Suche über alle Befehle (auch die der Desktop-Menüs), darunter wenige Abschnitte nach Zweck.
 */
export function MobileMenu({ sections, commands, onRun }: { sections: MobileSection[]; commands: () => PaletteCommand[]; onRun: (item: Item) => void }) {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState<Level[]>([]);
  const [query, setQuery] = useState('');

  const close = () => {
    setOpen(false);
    setStack([]);
    setQuery('');
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (stack.length) setStack(stack.slice(0, -1));
      else close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, stack]);

  const words = query.trim().toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
  const hits = useMemo(() => {
    if (!open || !words.length) return [];
    return commands()
      .filter((c) => words.every((w) => `${c.path.join(' ')} ${c.label}`.toLocaleLowerCase('de').includes(w)))
      .slice(0, 20);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `words` ist aus `query` abgeleitet
  }, [open, query]);

  const level = stack[stack.length - 1];

  function pick(item: Item) {
    if (item.disabled) return;
    if (item.submenu) setStack([...stack, { title: item.label, items: item.submenu }]);
    else {
      close();
      onRun(item);
    }
  }

  const row = (e: Item, i: number) => (
    <button key={i} type="button" className={`msheet-row${e.disabled ? ' is-disabled' : ''}`} disabled={e.disabled} onClick={() => pick(e)}>
      <span className="msheet-label">{e.label}</span>
      {e.checked && <Icon name="check" className="msheet-tick" />}
      {e.submenu && <Icon name="chevron" className="msheet-chev" />}
    </button>
  );

  return (
    <>
      <button type="button" className="mb-mobile-btn" aria-label="Menü" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Icon name="more" />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <motion.div className="sheet-backdrop is-menu" onClick={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.div
              className="msheet"
              role="dialog"
              aria-label="Menü"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
            >
              <div className="sheet-head">
                {level ? (
                  <button type="button" className="msheet-back" onClick={() => setStack(stack.slice(0, -1))}>
                    <Icon name="chevron" /> Zurück
                  </button>
                ) : (
                  <span className="sheet-grab" aria-hidden="true" />
                )}
                {level && <strong className="msheet-title">{level.title}</strong>}
                <button type="button" className="sheet-done" onClick={close}>
                  Fertig
                </button>
              </div>
              <div className="msheet-body">
                {!level && (
                  <>
                    <input className="msheet-search" type="search" placeholder="Befehle suchen" aria-label="Befehle suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
                    {words.length > 0 ? (
                      hits.length ? (
                        hits.map((c, i) => (
                          <button
                            key={i}
                            type="button"
                            className="msheet-row"
                            onClick={() => {
                              close();
                              c.action();
                            }}
                          >
                            <span className="msheet-label">{c.label}</span>
                            <small>{c.path.join(' › ')}</small>
                          </button>
                        ))
                      ) : (
                        <p className="msheet-empty">Kein Befehl gefunden.</p>
                      )
                    ) : (
                      sections.map((sec, i) => (
                        <section key={i} className="msheet-sec">
                          {sec.title && <h3 className="msheet-head">{sec.title}</h3>}
                          {sec.items.filter(isItem).map(row)}
                        </section>
                      ))
                    )}
                  </>
                )}
                {level && level.items.map((e, i) => (isItem(e) ? row(e, i) : <hr key={i} className="msheet-sep" />))}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
