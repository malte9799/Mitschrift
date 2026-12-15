import { useMemo, useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { Icon } from '@/ui/Icon';
import { BarButton, BarSep, setBarSticky, useBlockBar } from '@/editor/BlockBar';
import { setBlockSelection } from '@/editor/BlockSelection';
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

export function RevisionView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const bar = useBlockBar(editor, getPos);
  const [view, setView] = useState<'edit' | 'mark' | 'diff'>('edit');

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
  const changed = added + removed > 0;
  const rows = useMemo(() => fold(lines), [lines]);

  function act(fn: (pos: number) => void) {
    const pos = getPos();
    if (pos === undefined) return;
    setBarSticky(editor, null);
    setBlockSelection(editor, []);
    fn(pos);
  }

  /** Aktuelle Fassung als neue Grundlage festhalten. */
  const rebase = () => act(() => updateAttributes({ base: node.content.toJSON() }));

  /** Zurück zur festgehaltenen Fassung. */
  const restore = () =>
    act((pos) => {
      if (!baseNodes.length) return;
      editor.view.dispatch(editor.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, Fragment.from(baseNodes)));
    });

  const accept = () => act((pos) => editor.chain().focus().unwrapRevision(pos).run());

  return (
    <NodeViewWrapper className={`revision is-${view}${changed ? ' has-changes' : ''}`}>
      {bar.render(
        <>
          <BarButton icon="check" label="Änderungen übernehmen und Vergleich beenden" text="Übernehmen" onClick={accept} />
          <BarButton icon="sync" label="Aktuelle Fassung als neue Grundlage festhalten" text="Neu festhalten" onClick={rebase} disabled={!changed} />
          <BarSep />
          <BarButton icon="undo" label="Zur festgehaltenen Fassung zurückkehren" text="Zurücksetzen" onClick={restore} disabled={!changed} danger />
        </>,
      )}
      <div className="revision-head" contentEditable={false}>
        <span className="revision-title">
          <Icon name="diff" /> Korrektur
        </span>
        <span className="revision-stat" aria-label={`${added} Zeilen neu, ${removed} entfernt`}>
          {changed ? (
            <>
              <b className="is-add">+{added}</b> <b className="is-del">−{removed}</b>
            </>
          ) : (
            'unverändert'
          )}
        </span>
        <span className="revision-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'edit'} className={view === 'edit' ? 'is-active' : ''} onClick={() => setView('edit')}>
            Bearbeiten
          </button>
          <button type="button" role="tab" aria-selected={view === 'mark'} className={view === 'mark' ? 'is-active' : ''} onClick={() => setView('mark')}>
            Markiert
          </button>
          <button type="button" role="tab" aria-selected={view === 'diff'} className={view === 'diff' ? 'is-active' : ''} onClick={() => setView('diff')}>
            Diff
          </button>
        </span>
      </div>

      {view === 'diff' && (
        <div className="revision-diff" contentEditable={false} role="table" aria-label="Änderungen gegenüber der festgehaltenen Fassung">
          {!changed && <p className="revision-empty">Noch nichts geändert. Wechsle zu „Bearbeiten“ und überarbeite den Text – die Unterschiede erscheinen hier.</p>}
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
      )}

      {/* Der Inhalt bleibt immer eingehängt (sonst ginge die Bearbeitung verloren), in der Diff-Ansicht nur verborgen. */}
      <div className="revision-content" hidden={view === 'diff'}>
        <NodeViewContent className="revision-body" />
      </div>
    </NodeViewWrapper>
  );
}
