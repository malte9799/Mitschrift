import { useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { BlockThumbnail } from './BlockThumbnails';
import { prepareBlockInsert } from './BlockSelection';
import { blockTypes, type BlockTypeDef, type BlockTypeId } from './blockTypes';
import { asideGroups, type AsideTile } from './blocksAsideLayout';

interface BlocksAsideProps {
  editor: Editor;
}

const RECENT_KEY = 'mitschrift.blocksAside.recent';
const COLLAPSED_KEY = 'mitschrift.blocksAside.collapsed';
const RECENT_MAX = 4;

const byId = new Map(blockTypes.map((b) => [b.id, b]));

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* Speicher voll oder gesperrt – beides ist nur Komfort. */
  }
}

/** Kachel → Kartenart: Familien sind breit, Einzelkarten paarweise; bleibt eine Einzelkarte allein, wird sie breit. */
type Placed = { tile: AsideTile; kind: 'family' | 'half' | 'wide' };
function place(tiles: AsideTile[]): Placed[] {
  const out: Placed[] = [];
  let run: AsideTile[] = [];
  const flush = () => {
    run.forEach((tile, i) => out.push({ tile, kind: run.length % 2 === 1 && i === run.length - 1 ? 'wide' : 'half' }));
    run = [];
  };
  for (const tile of tiles) {
    if (tile.variants.length > 1) {
      flush();
      out.push({ tile, kind: 'family' });
    } else run.push(tile);
  }
  flush();
  return out;
}

const single = (b: BlockTypeDef): AsideTile => ({ label: b.label, hint: b.label, variants: [{ id: b.id, chip: '' }] });

/** "Einfügen"-Tab: Blöcke an der Cursor-Position einfügen – nach Aufgabe gruppiert, mit Suche und „Zuletzt benutzt“. */
export function BlocksAside({ editor }: BlocksAsideProps) {
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(() => readList(RECENT_KEY).filter((id) => byId.has(id as BlockTypeId)) as BlockTypeId[]);
  const [collapsed, setCollapsed] = useState(() => new Set(readList(COLLAPSED_KEY)));
  const q = query.trim().toLowerCase();

  function insert(id: BlockTypeId) {
    const def = byId.get(id);
    if (!def) return;
    // Spalten nehmen die ausgewählten Blöcke mit – die Auswahl darf vorher nicht fallen.
    if (!id.startsWith('columns')) prepareBlockInsert(editor);
    def.run(editor);
    const next = [id, ...recent.filter((r) => r !== id)].slice(0, RECENT_MAX);
    setRecent(next);
    writeList(RECENT_KEY, next);
  }

  function toggleGroup(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
    writeList(COLLAPSED_KEY, [...next]);
  }

  const hits = useMemo(
    () => (q ? blockTypes.filter((b) => b.label.toLowerCase().includes(q) || b.keywords.some((k) => k.includes(q))) : []),
    [q],
  );

  // Kacheln, deren Blöcke es auf dieser Plattform nicht gibt (KI nur in der Desktop-App), fallen weg.
  const groups = useMemo(
    () =>
      asideGroups
        .map((g) => ({ ...g, placed: place(g.tiles.filter((t) => t.variants.every((v) => byId.has(v.id)))) }))
        .filter((g) => g.placed.length > 0),
    [],
  );

  return (
    <div className="c-blocks-aside">
      <label className="c-ba-search">
        <Icon name="search" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && hits[0]) {
              e.preventDefault();
              insert(hits[0].id);
              setQuery('');
            } else if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
          placeholder="Block suchen …"
          aria-label="Block suchen"
        />
      </label>

      {q ? (
        hits.length === 0 ? (
          <p className="c-ba-empty">Kein Block für „{query.trim()}“.</p>
        ) : (
          <Cards placed={place(hits.map(single))} onInsert={insert} />
        )
      ) : (
        <>
          {recent.length > 0 && (
            <section className="c-ba-group">
              <h2 className="c-ba-heading is-static">Zuletzt benutzt</h2>
              <div className="c-ba-minis" style={{ gridTemplateColumns: `repeat(${RECENT_MAX}, minmax(0, 1fr))` }}>
                {recent.map((id) => (
                  <Mini key={id} id={id} caption={byId.get(id)!.label} onInsert={insert} />
                ))}
              </div>
            </section>
          )}
          {groups.map((g) => {
            const open = !collapsed.has(g.id);
            return (
              <section key={g.id} className="c-ba-group">
                <h2>
                  <button type="button" className="c-ba-heading" aria-expanded={open} onClick={() => toggleGroup(g.id)}>
                    <Icon name="chevron" className={open ? '' : 'is-closed'} />
                    {g.label}
                  </button>
                </h2>
                {open && <Cards placed={g.placed} onInsert={insert} />}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function Cards({ placed, onInsert }: { placed: Placed[]; onInsert: (id: BlockTypeId) => void }) {
  return (
    <div className="c-ba-grid">
      {placed.map(({ tile, kind }) =>
        kind === 'family' ? (
          <div key={tile.label} className="c-ba-card is-family">
            <div className="c-ba-family-head">
              <span className="c-ba-label">{tile.label}</span>
              <span className="c-ba-hint">{tile.hint}</span>
            </div>
            <div className="c-ba-minis" style={{ gridTemplateColumns: `repeat(${tile.variants.length}, minmax(0, 1fr))` }}>
              {tile.variants.map((v) => (
                <Mini key={v.id} id={v.id} caption={v.chip} onInsert={onInsert} />
              ))}
            </div>
          </div>
        ) : (
          <button
            key={tile.label}
            type="button"
            data-block-insert=""
            className={`c-ba-card is-${kind}`}
            title={tile.hint}
            onClick={() => onInsert(tile.variants[0].id)}
          >
            <span className="c-ba-thumb">
              <BlockThumbnail id={tile.variants[0].id} />
            </span>
            <span className="c-ba-text">
              <span className="c-ba-label">{tile.label}</span>
              {kind === 'wide' && tile.hint !== tile.label && <span className="c-ba-hint">{tile.hint}</span>}
            </span>
          </button>
        ),
      )}
    </div>
  );
}

function Mini({ id, caption, onInsert }: { id: BlockTypeId; caption: string; onInsert: (id: BlockTypeId) => void }) {
  return (
    <button type="button" data-block-insert="" className="c-ba-mini" title={byId.get(id)?.label ?? caption} onClick={() => onInsert(id)}>
      <span className="c-ba-thumb">
        <BlockThumbnail id={id} />
      </span>
      <span className="c-ba-caption">{caption}</span>
    </button>
  );
}
