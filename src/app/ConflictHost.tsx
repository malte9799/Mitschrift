import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage, KEEP_VERSIONS, type ConflictChoice, type Note, type NoteConflict } from '@/storage';
import { onConflictsChanged } from '@/storage/changes';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { collapse, fmtDate } from '@/editor/history/HistoryDialog';
import { diffBlocks } from '@/editor/history/blockDiff';
import { Icon } from '@/ui/Icon';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { plural } from '@/ui/plural';

function useConflicts() {
  const [list, setList] = useState<NoteConflict[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listConflicts().then((l) => alive && setList(l));
    void load();
    const off = onConflictsChanged(() => void load());
    return () => {
      alive = false;
      off();
    };
  }, []);
  return list;
}

/** Hinweis „Sync-Konflikte“ unten rechts, solange es welche gibt; öffnet den Dialog zum Auflösen. */
export function ConflictHost() {
  const conflicts = useConflicts();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!conflicts.length) setOpen(false);
  }, [conflicts.length]);
  return (
    <>
      <AnimatePresence>
        {conflicts.length > 0 && !open && (
          <motion.button
            type="button"
            className="c-conflict-pill"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            onClick={() => setOpen(true)}
          >
            <Icon name="sync" />
            {plural(conflicts.length, 'Sync-Konflikt', 'Sync-Konflikte')} lösen
          </motion.button>
        )}
      </AnimatePresence>
      {open && conflicts.length > 0 && <ConflictDialog conflicts={conflicts} onClose={() => setOpen(false)} />}
    </>
  );
}

function ConflictDialog({ conflicts, onClose }: { conflicts: NoteConflict[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  const [busy, setBusy] = useState(false);
  // Gelöste Konflikte verschwinden aus der Liste – der nächste rückt nach.
  const conflict = conflicts[0];
  const [mine, setMine] = useState<Note | null>(null);

  useEffect(() => {
    let alive = true;
    setMine(null);
    void storage.getNote(conflict.noteId).then((n) => alive && setMine(n ?? null));
    return () => {
      alive = false;
    };
  }, [conflict.noteId, conflict.theirs]);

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

  const rows = useMemo(() => (mine ? collapse(diffBlocks(mine.content, conflict.theirs.content)) : []), [mine, conflict.theirs]);
  const changes = rows.filter((r) => r.kind === 'add' || r.kind === 'del').length;
  const titleChanged = !!mine && mine.title !== conflict.theirs.title;

  async function resolve(choice: ConflictChoice) {
    if (!mine) return;
    setBusy(true);
    try {
      // Was wegfällt, bleibt im Versionsverlauf erhalten.
      const lost = choice === 'theirs' ? mine : choice === 'mine' ? conflict.theirs : null;
      if (lost?.content.trim()) await storage.addVersion({ noteId: mine.id, at: lost.updatedAt, title: lost.title, content: lost.content }, KEEP_VERSIONS);
      await storage.resolveConflict(conflict.key, choice);
      notifyNotesChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div ref={ref} className="c-history c-conflict" role="dialog" aria-modal="true" aria-label="Sync-Konflikt lösen" tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <header className="c-history-head">
          <h2>Sync-Konflikt</h2>
          <span className="c-history-sub">
            {conflict.theirs.title.trim() || 'Ohne Titel'}
            {conflicts.length > 1 && ` · ${conflicts.length} offen`}
          </span>
          <button type="button" className="c-history-close" onClick={onClose} aria-label="Schließen">
            <Icon name="x" />
          </button>
        </header>
        <div className="c-conflict-body">
          <p className="c-history-hint">
            Dein Sync-Dienst hat zwei Fassungen dieser Notiz angelegt (<code>{conflict.file}</code>). Unten siehst du, was die andere Fassung gegenüber deiner ändert.
            Was du nicht behältst, bleibt im Versionsverlauf erreichbar.
          </p>
          {mine && (
            <dl className="c-conflict-meta">
              <div>
                <dt>Deine Fassung</dt>
                <dd>{fmtDate(mine.updatedAt)}</dd>
              </div>
              <div>
                <dt>Andere Fassung</dt>
                <dd>{fmtDate(conflict.theirs.updatedAt)}</dd>
              </div>
            </dl>
          )}
          {titleChanged && (
            <p className="c-conflict-title">
              Titel: „{mine!.title.trim() || 'Ohne Titel'}“ → „{conflict.theirs.title.trim() || 'Ohne Titel'}“
            </p>
          )}
          <div className="c-history-view">
            {!mine ? null : changes === 0 ? (
              <p className="c-history-hint">Der Inhalt ist gleich – es unterscheidet sich nur Titel oder Einstellung der Notiz.</p>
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
                        <span className="sr-only">{r.kind === 'add' ? 'Nur in der anderen Fassung: ' : r.kind === 'del' ? 'Nur in deiner Fassung: ' : ''}</span>
                        {r.text}
                      </p>
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        </div>
        <footer className="c-conflict-actions">
          <button type="button" className="b-btn" disabled={busy || !mine} onClick={() => void resolve('both')}>
            Beide behalten
          </button>
          <span className="c-conflict-spacer" />
          <button type="button" className="b-btn" disabled={busy || !mine} onClick={() => void resolve('theirs')}>
            Andere Fassung übernehmen
          </button>
          <button type="button" className="b-btn b-btn-primary" disabled={busy || !mine} onClick={() => void resolve('mine')}>
            Meine behalten
          </button>
        </footer>
      </div>
    </div>
  );
}
