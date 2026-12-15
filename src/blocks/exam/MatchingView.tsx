import { useMemo, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { shuffle } from '../jsonAttr';
import { emptyPairs, type MatchPair } from './nodes';

export function MatchingView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const pairs = node.attrs.pairs as MatchPair[];
  const set = (pairs: MatchPair[]) => updateAttributes({ pairs });
  return (
    <NodeViewWrapper className="b-block b-exam" data-interactive="">
      {bar.render(<BarButton icon="plus" label="Paar hinzufügen" text="Paar" onClick={() => set([...pairs, { left: '', right: '' }])} />)}
      <div contentEditable={false}>
        <div className="b-block-head">
          <span className="b-block-badge">
            <Icon name="swap" /> Zuordnen
          </span>
          <span className="b-block-meta">{pairs.length} Paare</span>
        </div>
        {editable ? (
          <div className="b-exam-edit">
            {pairs.map((p, i) => (
              <div key={i} className="b-exam-row">
                <span className="b-cards-num">{i + 1}</span>
                <input value={p.left} placeholder="Begriff" onChange={(e) => set(pairs.map((x, j) => (j === i ? { ...x, left: e.target.value } : x)))} />
                <Icon name="arrowRight" className="b-exam-arrow" />
                <input value={p.right} placeholder="Passende Antwort" onChange={(e) => set(pairs.map((x, j) => (j === i ? { ...x, right: e.target.value } : x)))} />
                <button type="button" className="b-icon-btn" aria-label="Paar entfernen" disabled={pairs.length <= 2} onClick={() => set(pairs.filter((_, j) => j !== i))}>
                  <Icon name="x" />
                </button>
              </div>
            ))}
            <button type="button" className="b-add-btn" onClick={() => set([...pairs, { left: '', right: '' }])}>
              <Icon name="plus" /> Paar hinzufügen
            </button>
          </div>
        ) : (
          <MatchingPlayer pairs={pairs} />
        )}
      </div>
    </NodeViewWrapper>
  );
}

function MatchingPlayer({ pairs }: { pairs: MatchPair[] }) {
  const usable = useMemo(() => (pairs.length ? pairs : emptyPairs()).filter((p) => p.left.trim() && p.right.trim()), [pairs]);
  const [round, setRound] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- neu mischen bei jeder Runde
  const order = useMemo(() => shuffle(usable.length), [usable.length, round]);
  /** Je linker Zeile die gewählte rechte Antwort (Index in `usable`). */
  const [placed, setPlaced] = useState<(number | null)[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const slots = usable.map((_, i) => placed[i] ?? null);

  if (usable.length < 2) return <p className="b-empty">Noch keine Paare – im Bearbeiten-Modus welche anlegen.</p>;

  const used = new Set(slots.filter((s): s is number => s !== null));
  const bank = order.filter((i) => !used.has(i));
  const correct = slots.filter((s, i) => s === i).length;

  function place(row: number) {
    if (checked) return;
    if (selected === null) {
      // Bereits gesetzte Antwort wieder in den Vorrat holen.
      if (slots[row] !== null) setPlaced(slots.map((s, i) => (i === row ? null : s)));
      return;
    }
    setPlaced(slots.map((s, i) => (i === row ? selected : s)));
    setSelected(null);
  }

  function restart() {
    setPlaced([]);
    setSelected(null);
    setChecked(false);
    setRound((r) => r + 1);
  }

  return (
    <div className="b-match">
      <div className="b-match-rows">
        {usable.map((p, i) => {
          const s = slots[i];
          const state = !checked || s === null ? '' : s === i ? ' is-ok' : ' is-bad';
          return (
            <div key={i} className="b-match-row">
              <span className="b-match-left">{p.left}</span>
              <button type="button" className={`b-match-slot${s === null ? ' is-empty' : ''}${selected !== null && s === null ? ' is-target' : ''}${state}`} onClick={() => place(i)} disabled={checked && s === null}>
                {s === null ? (selected !== null ? 'Hier ablegen' : '…') : usable[s].right}
                {checked && s !== null && s !== i && <small className="b-match-fix">Richtig: {p.right}</small>}
              </button>
            </div>
          );
        })}
      </div>
      {!checked && (
        <div className="b-match-bank" aria-label="Antworten zum Zuordnen">
          {bank.map((i) => (
            <button key={i} type="button" className={`b-chip${selected === i ? ' is-selected' : ''}`} onClick={() => setSelected(selected === i ? null : i)}>
              {usable[i].right}
            </button>
          ))}
          {bank.length === 0 && <span className="b-empty">Alle Antworten verteilt – jetzt prüfen.</span>}
        </div>
      )}
      <div className="b-exam-actions">
        {checked ? (
          <>
            <strong className="b-exam-score">
              {correct} von {usable.length} richtig
            </strong>
            <button type="button" className="b-btn" onClick={restart}>
              <Icon name="shuffle" /> Nochmal
            </button>
          </>
        ) : (
          <button type="button" className="b-btn b-btn-primary" disabled={bank.length > 0} onClick={() => setChecked(true)}>
            <Icon name="check" /> Prüfen
          </button>
        )}
      </div>
    </div>
  );
}
