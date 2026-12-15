import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage, snapshotNow, KEEP_VERSIONS, type Note, type NoteVersion } from '@/storage';
import { emitExternalChange } from '@/storage/changes';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { NotePreview } from '@/app/NotePreview';
import { Icon } from '@/ui/Icon';
import { confirmDialog } from '@/ui/Dialog';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { plural } from '@/ui/plural';
import { diffBlocks, type DiffRow } from './blockDiff';

export const fmtDate = (ts: number) =>
  new Date(ts).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Unveränderte Blöcke zwischen zwei Änderungen zusammenfassen – nur der Rand von je einem Block bleibt als Kontext. */
export function collapse(rows: DiffRow[]): (DiffRow | { kind: 'gap'; count: number })[] {
  const out: (DiffRow | { kind: 'gap'; count: number })[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== 'same') {
      out.push(rows[i++]);
      continue;
    }
    let j = i;
    while (j < rows.length && rows[j].kind === 'same') j++;
    const run = rows.slice(i, j);
    const atStart = i === 0;
    const atEnd = j === rows.length;
    const keepHead = atStart ? 0 : 1;
    const keepTail = atEnd ? 0 : 1;
    if (run.length <= keepHead + keepTail + 1) out.push(...run);
    else {
      out.push(...run.slice(0, keepHead), { kind: 'gap', count: run.length - keepHead - keepTail }, ...run.slice(run.length - keepTail));
    }
    i = j;
  }
  return out;
}

interface HistoryDialogProps {
  note: Note;
  onClose: () => void;
}

/** Versionsverlauf einer Notiz: frühere Stände ansehen, mit dem aktuellen vergleichen, wiederherstellen. */
export function HistoryDialog({ note, onClose }: HistoryDialogProps) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<'diff' | 'preview'>('diff');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);

  useEffect(() => {
    let alive = true;
    storage.listVersions(note.id).then((list) => {
      if (!alive) return;
      setVersions(list);
      setSelected(list[0]?.id ?? null);
    });
    return () => {
      alive = false;
    };
  }, [note.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const version = versions?.find((v) => v.id === selected) ?? null;
  const rows = useMemo(() => (version ? collapse(diffBlocks(version.content, note.content)) : []), [version, note.content]);
  const changes = rows.filter((r) => r.kind === 'add' || r.kind === 'del').length;
  const preview = useMemo(() => (version ? ({ ...note, id: version.id, title: version.title, content: version.content, updatedAt: version.at } satisfies Note) : null), [version, note]);

  async function restore() {
    if (!version) return;
    const ok = await confirmDialog(
      `Stand vom ${fmtDate(version.at)} wiederherstellen? Die jetzige Fassung wird vorher im Verlauf gesichert, du kannst also jederzeit zurück.`,
      { confirmLabel: 'Wiederherstellen' },
    );
    if (!ok) return;
    setBusy(true);
    try {
      await snapshotNow(note.id, version.content);
      await storage.updateNote(note.id, { content: version.content, title: version.title });
      notifyNotesChanged();
      onClose();
      // Notizseite baut den Editor mit dem wiederhergestellten Stand neu auf.
      emitExternalChange({ notes: [note.id], tags: false, snippets: false, terms: false, events: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AnimatePresence>
      <motion.div className="dialog-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <motion.div
          ref={ref}
          className="c-history"
          role="dialog"
          aria-modal="true"
          aria-label="Versionsverlauf"
          tabIndex={-1}
          onMouseDown={(e) => e.stopPropagation()}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: 'spring', bounce: 0.2, duration: 0.35 }}
        >
          <header className="c-history-head">
            <h2>Versionsverlauf</h2>
            <span className="c-history-sub">{note.title.trim() || 'Ohne Titel'}</span>
            <button type="button" className="c-history-close" onClick={onClose} aria-label="Schließen">
              <Icon name="x" />
            </button>
          </header>

          {versions === null ? null : versions.length === 0 ? (
            <div className="c-history-empty">
              <Icon name="clock" />
              <p>Noch keine früheren Stände.</p>
              <p className="c-history-hint">Mitschrift sichert den Stand, bevor du nach einer Pause weiterschreibst – und bei langen Sitzungen alle 30 Minuten. Pro Notiz bleiben die letzten {KEEP_VERSIONS} Stände erhalten.</p>
            </div>
          ) : (
            <div className="c-history-body">
              <ul className="c-history-list" aria-label="Frühere Stände">
                {versions.map((v) => (
                  <li key={v.id}>
                    <button type="button" className={v.id === selected ? 'active' : ''} onClick={() => setSelected(v.id)}>
                      <span>{fmtDate(v.at)}</span>
                      {v.title !== note.title && <em>{v.title.trim() || 'Ohne Titel'}</em>}
                    </button>
                  </li>
                ))}
              </ul>
              <section className="c-history-main">
                <div className="c-history-bar">
                  <div className="mb-seg" role="radiogroup" aria-label="Ansicht">
                    <button type="button" role="radio" aria-checked={view === 'diff'} onClick={() => setView('diff')}>
                      Änderungen
                    </button>
                    <button type="button" role="radio" aria-checked={view === 'preview'} onClick={() => setView('preview')}>
                      Vorschau
                    </button>
                  </div>
                  <span className="c-history-count">{view === 'diff' ? `${plural(changes, 'Änderung', 'Änderungen')} bis heute` : 'Dieser Stand'}</span>
                  <button type="button" className="b-btn b-btn-primary" onClick={() => void restore()} disabled={!version || busy}>
                    Wiederherstellen
                  </button>
                </div>
                <div className="c-history-view">
                  {view === 'preview' && preview && <NotePreview note={preview} tags={[]} fit="natural" limit={1000} full />}
                  {view === 'diff' &&
                    (changes === 0 ? (
                      <p className="c-history-hint">Dieser Stand ist gleich der aktuellen Fassung.</p>
                    ) : (
                      <div className="c-diff">
                        {rows.map((r, i) =>
                          r.kind === 'gap' ? (
                            <div key={i} className="c-diff-gap">
                              {plural(r.count, 'unveränderter Block', 'unveränderte Blöcke')}
                            </div>
                          ) : (
                            <div key={i} className={`c-diff-row ${r.kind}`}>
                              <span aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span>
                              <p>
                                <span className="sr-only">{r.kind === 'add' ? 'Neu: ' : r.kind === 'del' ? 'Entfernt: ' : ''}</span>
                                {r.text}
                              </p>
                            </div>
                          ),
                        )}
                      </div>
                    ))}
                </div>
              </section>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
