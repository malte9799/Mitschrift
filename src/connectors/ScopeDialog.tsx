import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { useNotes } from '@/hooks/useNotes';
import { childrenMap } from '@/app/noteLinks';
import { useCurrentVault } from '@/app/VaultSwitcher';
import { useSky } from '@/app/SkyBackground';
import type { Note } from '@/storage';
import { setConfig, useConnectorConfig } from './config';
import { sharedIds, withShared } from './scope';

type Step = 'choose' | 'pick';

interface Props {
  /** `pick` öffnet gleich die Auswahl der Dokumente. */
  step?: Step;
  onClose: () => void;
  /** Nach einer Wahl (z. B. um den Zugriff einzuschalten). */
  onDone?: () => void;
}

const OPTIONS = [
  { id: 'daily', title: 'Tagesnotizen und Aufgaben', text: 'Nur deine Tagesnotizen mit ihren Aufgaben – praktisch für Planung und Tagesrückblick.', icon: 'sun' },
  { id: 'pick', title: 'Ausgewählte Dokumente', text: 'Du bestimmst, welche Dokumente Agenten sehen. Unterseiten gehören dazu.', icon: 'checkbox' },
  { id: 'all', title: 'Alle Dokumente', text: 'Agenten sehen alle Dokumente in diesem Vault.', icon: 'layoutGrid' },
] as const;

/** Freigabe für KI-Agenten wählen: Tagesnotizen, ausgewählte Dokumente oder alles. */
export function ScopeDialog({ step: initial = 'choose', onClose, onDone }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>(initial);
  const { mcpScope } = useConnectorConfig();
  const vault = useCurrentVault().key;
  const sky = useSky();
  useFocusTrap(ref, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  function choose(id: (typeof OPTIONS)[number]['id']) {
    if (id === 'pick') return setStep('pick');
    if (id === 'all') setConfig({ mcpScope: { ...mcpScope, mode: 'all' } });
    else setConfig({ mcpScope: { ...withShared(mcpScope, vault, []), mode: 'selected', daily: true } });
    onDone?.();
    onClose();
  }

  // Ans Fenster gehängt (nicht in die Seite), damit der Dialog übers ganze Fenster zentriert ist; `cx-vars` bringt die Farben des Himmels mit.
  return createPortal(
    <motion.div className="dialog-backdrop cx-vars" data-sky={sky} onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div ref={ref} className={`dialog cx-dialog${step === 'pick' ? ' is-pick' : ''}`} role="dialog" aria-modal="true" aria-label="Freigabe für KI-Agenten" onMouseDown={(e) => e.stopPropagation()}>
        {step === 'choose' ? (
          <>
            <h2 className="cx-dialog-title">
              Was dürfen <em>KI-Agenten</em> sehen?
            </h2>
            <div className="cx-options">
              {OPTIONS.map((o) => (
                <button key={o.id} type="button" className="cx-option" onClick={() => choose(o.id)}>
                  <Icon name={o.icon} className="cx-option-icon" />
                  <span className="cx-option-text">
                    <strong>{o.title}</strong>
                    <small>{o.text}</small>
                  </span>
                  <Icon name="arrowRight" className="cx-option-go" />
                </button>
              ))}
            </div>
          </>
        ) : (
          <Picker
            onBack={initial === 'choose' ? () => setStep('choose') : undefined}
            onDone={() => {
              onDone?.();
              onClose();
            }}
          />
        )}
      </div>
    </motion.div>,
    document.body,
  );
}

/** Dokumente ankreuzen. Eine angekreuzte Seite nimmt ihre Unterseiten mit (die erscheinen dann ausgegraut angehakt). */
function Picker({ onBack, onDone }: { onBack?: () => void; onDone: () => void }) {
  const notes = useNotes();
  const { mcpScope } = useConnectorConfig();
  const vault = useCurrentVault().key;
  const [picked, setPicked] = useState(() => new Set(mcpScope.mode === 'selected' ? sharedIds(mcpScope, vault) : []));
  const [daily, setDaily] = useState(mcpScope.mode === 'selected' && mcpScope.daily);
  const [query, setQuery] = useState('');
  const children = useMemo(() => childrenMap(notes ?? []), [notes]);

  // Baum flach mit Einrückung; bei einer Suche nur die Treffer.
  const rows = useMemo(() => {
    const out: { note: Note; depth: number; inherited: boolean }[] = [];
    const q = query.trim().toLowerCase();
    if (q) {
      for (const n of notes ?? []) if ((n.title || 'Ohne Titel').toLowerCase().includes(q)) out.push({ note: n, depth: 0, inherited: false });
      return out.slice(0, 200);
    }
    const walk = (parent: string | null, depth: number, inherited: boolean, seen: Set<string>) => {
      for (const n of children.get(parent) ?? []) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        out.push({ note: n, depth, inherited });
        walk(n.id, depth + 1, inherited || picked.has(n.id), seen);
      }
    };
    walk(null, 0, false, new Set());
    return out;
  }, [notes, children, picked, query]);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function save() {
    // Nur noch vorhandene Notizen merken.
    const known = new Set((notes ?? []).map((n) => n.id));
    setConfig({ mcpScope: { ...withShared(mcpScope, vault, [...picked].filter((id) => known.has(id))), mode: 'selected', daily } });
    onDone();
  }

  return (
    <div className="cx-picker">
      <div className="cx-picker-head">
        {onBack && (
          <button type="button" className="icon-btn" onClick={onBack} aria-label="Zurück">
            <Icon name="arrowLeft" />
          </button>
        )}
        <h2 className="cx-dialog-title is-small">Dokumente freigeben</h2>
      </div>
      <input className="cn-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Dokumente suchen …" aria-label="Dokumente suchen" autoFocus />
      <label className="cx-pick-daily">
        <input type="checkbox" role="switch" checked={daily} onChange={(e) => setDaily(e.target.checked)} />
        <span>
          Tagesnotizen
          <small>Alle Notizen mit dem Tag „Tagesnotiz“</small>
        </span>
      </label>
      <ul className="cx-pick-list" aria-label="Dokumente">
        {rows.map(({ note, depth, inherited }) => (
          <li key={note.id} style={{ '--depth': depth } as React.CSSProperties}>
            <label className={inherited ? 'is-inherited' : undefined} title={inherited ? 'Über die übergeordnete Seite freigegeben' : undefined}>
              <input type="checkbox" checked={inherited || picked.has(note.id)} disabled={inherited} onChange={() => toggle(note.id)} />
              <span>{note.title || 'Ohne Titel'}</span>
            </label>
          </li>
        ))}
        {notes && rows.length === 0 && <li className="cx-pick-empty">{query ? 'Nichts gefunden.' : 'Noch keine Dokumente.'}</li>}
      </ul>
      <div className="cx-picker-foot">
        <span className="cn-state">
          {picked.size === 0 && !daily ? 'Nichts ausgewählt – Agenten sehen dann keine Dokumente.' : `${picked.size} ${picked.size === 1 ? 'Dokument' : 'Dokumente'}${daily ? ' und Tagesnotizen' : ''}`}
        </span>
        <button type="button" className="b-btn cx-primary" onClick={save}>
          Freigeben
        </button>
      </div>
    </div>
  );
}
