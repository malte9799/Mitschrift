import { useMemo, useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Icon } from '@/ui/Icon';
import { CTX_SEP, showContextMenu, type CtxEntry } from '@/ui/contextMenu';
import { BarButton, BarSep, setBarSticky, useBlockBar } from '@/editor/BlockBar';
import { setBlockSelection } from '@/editor/BlockSelection';
import { useEditable } from '@/editor/useEditable';
import { confirmDialog } from '@/ui/Dialog';
import { diffLines, diffStats, linesOf, type DiffLine } from './diff';

/** Unveränderte Zeilen über diese Länge hinaus einklappen (Umfeld bleibt wie bei git diff). */
const CONTEXT = 2;

type Row = { kind: 'line'; line: DiffLine } | { kind: 'fold'; count: number };

function fold(lines: DiffLine[]): Row[] {
  const keep = lines.map((l, i) => l.op !== 'same' || lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((x) => x.op !== 'same'));
  const rows: Row[] = [];
  let hidden = 0;
  lines.forEach((line, i) => {
    if (keep[i]) {
      if (hidden) rows.push({ kind: 'fold', count: hidden });
      hidden = 0;
      rows.push({ kind: 'line', line });
    } else hidden++;
  });
  if (hidden) rows.push({ kind: 'fold', count: hidden });
  return rows;
}

/** Zustand und Aktionen einer Korrektur, gemeinsam für den Kopf-Block und die Sperre. */
function useRevision({ node, editor, getPos }: NodeViewProps) {
  const baseNodes = useMemo(() => {
    try {
      return ((node.attrs.base ?? []) as unknown[]).map((j) => editor.schema.nodeFromJSON(j));
    } catch {
      return [] as PMNode[];
    }
  }, [node.attrs.base, editor.schema]);

  const lines = useMemo(() => {
    const children: PMNode[] = [];
    node.forEach((c) => children.push(c));
    return diffLines(linesOf(baseNodes), linesOf(children));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- node ist bei jeder Änderung ein neues Objekt
  }, [baseNodes, node]);
  const { added, removed } = diffStats(lines);
  const rows = useMemo(() => fold(lines), [lines]);

  function act(fn: (pos: number) => void) {
    const pos = getPos();
    if (pos === undefined) return;
    setBarSticky(editor, null);
    setBlockSelection(editor, []);
    fn(pos);
  }
  return {
    added,
    removed,
    changed: added + removed > 0,
    rows,
    /** Aktuelle Fassung als neue Ausgangsfassung übernehmen. */
    rebase: () => act((pos) => editor.chain().rebaseRevision(pos).run()),
    /** Zurück zur Ausgangsfassung. */
    restore: () => act((pos) => editor.chain().restoreRevision(pos).run()),
    /** Vergleich beenden, Text bleibt. */
    accept: () => act((pos) => editor.chain().focus().unwrapRevision(pos).run()),
  };
}

function DiffTable({ rows, changed }: { rows: Row[]; changed: boolean }) {
  return (
    <div className="revision-diff" contentEditable={false} role="table" aria-label="Änderungen gegenüber der Ausgangsfassung">
      {!changed && <p className="revision-empty">Noch nichts geändert – die Unterschiede erscheinen hier, sobald du den Text überarbeitest.</p>}
      {changed &&
        rows.map((r, i) =>
          r.kind === 'fold' ? (
            <div key={i} className="revision-fold">
              ⋯ {r.count} unveränderte {r.count === 1 ? 'Zeile' : 'Zeilen'}
            </div>
          ) : (
            <div key={i} className={`revision-line is-${r.line.op}`} role="row">
              <span className="revision-no">{r.line.oldNo ?? ''}</span>
              <span className="revision-no">{r.line.newNo ?? ''}</span>
              <span className="revision-sign" aria-hidden="true">
                {r.line.op === 'add' ? '+' : r.line.op === 'del' ? '−' : ''}
              </span>
              <span className="revision-text">
                {r.line.pieces.map((p, k) => (p.changed && r.line.pieces.length > 1 ? <mark key={k}>{p.text}</mark> : <span key={k}>{p.text}</span>))}
                {r.line.pieces.every((p) => !p.text) && <span className="revision-blank">(leere Zeile)</span>}
              </span>
            </div>
          ),
        )}
    </div>
  );
}

/** Einträge für Rechtsklick auf das Schloss (und – ohne `toggleDiff` – im Editor-Menü). */
export function revisionEntries(editor: Editor, pos: number, extra?: { diff: boolean; toggleDiff: () => void }): CtxEntry[] {
  return [
    ...(extra ? [{ label: extra.diff ? 'Markiert anzeigen' : 'Als Diff anzeigen', action: extra.toggleDiff } as CtxEntry, CTX_SEP] : []),
    { label: 'Jetzige Fassung als Ausgang', action: () => void editor.chain().rebaseRevision(pos).run() },
    { label: 'Auf Ausgangsfassung zurücksetzen', danger: true, action: () => void editor.chain().restoreRevision(pos).run() },
    CTX_SEP,
    { label: 'Entsperren (Änderungen übernehmen)', action: () => void editor.chain().focus().unwrapRevision(pos).run() },
  ];
}

/** Sperre: der Text bleibt exakt, wo er ist; ein Rahmen und ein Schloss in der Ecke zeigen, dass verglichen wird. */
function LockView(props: NodeViewProps) {
  const { editor, getPos } = props;
  const editable = useEditable(editor);
  const r = useRevision(props);
  const [diff, setDiff] = useState(false);
  const tip = r.changed ? `Änderungen übernehmen · +${r.added} −${r.removed}` : 'Entsperren – noch nichts geändert';

  async function onLockClick() {
    if (!r.changed) return r.accept();
    const ok = await confirmDialog('Änderungen übernehmen? Die Markierungen verschwinden, der Text bleibt, wie er jetzt ist, und der Bereich wird entsperrt.', {
      confirmLabel: 'Übernehmen',
      cancelLabel: 'Abbrechen',
    });
    if (ok) r.accept();
  }

  return (
    <NodeViewWrapper className={`revision is-lock is-mark${r.changed ? ' has-changes' : ''}${diff ? ' is-diff' : ''}${editable ? '' : ' is-readonly'}`}>
      {editable && (
        <button
          type="button"
          className="revision-lock"
          contentEditable={false}
          title={tip}
          aria-label={tip}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void onLockClick()}
          onContextMenu={(e) => {
            const pos = getPos();
            if (pos !== undefined) showContextMenu(e, revisionEntries(editor, pos, { diff, toggleDiff: () => setDiff(!diff) }));
          }}
        >
          <Icon name="lock" className="is-closed" />
          <Icon name="unlock" className="is-open" />
          <Icon name="check" className="is-check" />
        </button>
      )}
      {diff && <DiffTable rows={r.rows} changed={r.changed} />}
      <div className="revision-content" hidden={diff}>
        <NodeViewContent className="revision-body" />
      </div>
    </NodeViewWrapper>
  );
}

/** Eigener Block mit Kopf, Tabs (Bearbeiten · Markiert · Diff) und Leiste. */
function BlockView(props: NodeViewProps) {
  const { editor, getPos } = props;
  const bar = useBlockBar(editor, getPos);
  const [view, setView] = useState<'edit' | 'mark' | 'diff'>('edit');
  const r = useRevision(props);
  const tabs = [
    ['edit', 'Bearbeiten'],
    ['mark', 'Markiert'],
    ['diff', 'Diff'],
  ] as const;

  return (
    <NodeViewWrapper className={`revision is-${view}${r.changed ? ' has-changes' : ''}`}>
      {bar.render(
        <>
          <BarButton icon="check" label="Änderungen übernehmen und Vergleich beenden" text="Übernehmen" onClick={r.accept} />
          <BarButton icon="sync" label="Aktuelle Fassung als neue Ausgangsfassung übernehmen" text="Neuer Ausgang" onClick={r.rebase} disabled={!r.changed} />
          <BarSep />
          <BarButton icon="undo" label="Zur Ausgangsfassung zurückkehren" text="Zurücksetzen" onClick={r.restore} disabled={!r.changed} danger />
        </>,
      )}
      <div className="revision-head" contentEditable={false}>
        <span className="revision-title">
          <Icon name="diff" /> Korrektur
        </span>
        <span className="revision-stat" aria-label={`${r.added} Zeilen neu, ${r.removed} entfernt`}>
          {r.changed ? (
            <>
              <b className="is-add">+{r.added}</b> <b className="is-del">−{r.removed}</b>
            </>
          ) : (
            'unverändert'
          )}
        </span>
        <span className="revision-tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? 'is-active' : ''} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </span>
      </div>
      {view === 'diff' && <DiffTable rows={r.rows} changed={r.changed} />}
      {/* Der Inhalt bleibt immer eingehängt (sonst ginge die Bearbeitung verloren), in der Diff-Ansicht nur verborgen. */}
      <div className="revision-content" hidden={view === 'diff'}>
        <NodeViewContent className="revision-body" />
      </div>
    </NodeViewWrapper>
  );
}

export function RevisionView(props: NodeViewProps) {
  return props.node.attrs.lock ? <LockView {...props} /> : <BlockView {...props} />;
}
