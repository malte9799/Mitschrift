import { useMemo, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { shuffle } from '../jsonAttr';

export function OrderingView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const items = node.attrs.items as string[];
  const question = node.attrs.question as string;
  const setItems = (items: string[]) => updateAttributes({ items });
  const move = (i: number, d: number) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setItems(next);
  };
  return (
    <NodeViewWrapper className="b-block b-exam" data-interactive="">
      {bar.render(<BarButton icon="plus" label="Schritt hinzufügen" text="Schritt" onClick={() => setItems([...items, ''])} />)}
      <div contentEditable={false}>
        <div className="b-block-head">
          <span className="b-block-badge">
            <Icon name="steps" /> Reihenfolge
          </span>
          <span className="b-block-meta">{items.length} Schritte</span>
        </div>
        {editable ? (
          <div className="b-exam-edit">
            <input className="b-quiz-question" value={question} placeholder="Aufgabe, z. B. „Bringe die Phasen der Mitose in die richtige Reihenfolge“" onChange={(e) => updateAttributes({ question: e.target.value })} />
            <p className="b-exam-hint">Trage die Schritte in der richtigen Reihenfolge ein – beim Lernen werden sie gemischt.</p>
            {items.map((it, i) => (
              <div key={i} className="b-exam-row">
                <span className="b-cards-num">{i + 1}</span>
                <input value={it} placeholder={`Schritt ${i + 1}`} onChange={(e) => setItems(items.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className="b-icon-btn" aria-label="Nach oben" disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="arrowUp" />
                </button>
                <button type="button" className="b-icon-btn" aria-label="Nach unten" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="arrowDown" />
                </button>
                <button type="button" className="b-icon-btn" aria-label="Schritt entfernen" disabled={items.length <= 2} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                  <Icon name="x" />
                </button>
              </div>
            ))}
            <button type="button" className="b-add-btn" onClick={() => setItems([...items, ''])}>
              <Icon name="plus" /> Schritt hinzufügen
            </button>
          </div>
        ) : (
          <OrderingPlayer question={question} items={items} />
        )}
      </div>
    </NodeViewWrapper>
  );
}

/** Gemischte Reihenfolge, die garantiert von der richtigen abweicht. */
function mixed(n: number): number[] {
  for (let t = 0; t < 12; t++) {
    const o = shuffle(n);
    if (o.some((v, i) => v !== i)) return o;
  }
  return Array.from({ length: n }, (_, i) => (i + 1) % n);
}

function OrderingPlayer({ question, items }: { question: string; items: string[] }) {
  const usable = useMemo(() => items.map((text, index) => ({ text, index })).filter((x) => x.text.trim()), [items]);
  const [round, setRound] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- neu mischen bei jeder Runde
  const start = useMemo(() => mixed(usable.length), [usable.length, round]);
  const [order, setOrder] = useState<number[] | null>(null);
  const [checked, setChecked] = useState(false);
  const current = order ?? start;

  if (usable.length < 2) return <p className="b-empty">Noch keine Schritte – im Bearbeiten-Modus welche anlegen.</p>;

  const move = (i: number, d: number) => {
    if (checked) return;
    const next = [...current];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setOrder(next);
  };
  const right = current.filter((v, i) => v === i).length;

  return (
    <div className="b-order">
      {question && <h4 className="b-quiz-title">{question}</h4>}
      <ol className="b-order-list">
        {current.map((v, i) => (
          <li key={v} className={checked ? (v === i ? 'is-ok' : 'is-bad') : undefined}>
            <span className="b-cards-num">{i + 1}</span>
            <span className="b-order-text">{usable[v].text}</span>
            {!checked && (
              <span className="b-order-moves">
                <button type="button" className="b-icon-btn" aria-label="Nach oben" disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="arrowUp" />
                </button>
                <button type="button" className="b-icon-btn" aria-label="Nach unten" disabled={i === current.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="arrowDown" />
                </button>
              </span>
            )}
            {checked && v !== i && <small className="b-match-fix">gehört an Stelle {v + 1}</small>}
          </li>
        ))}
      </ol>
      <div className="b-exam-actions">
        {checked ? (
          <>
            <strong className="b-exam-score">
              {right} von {usable.length} an der richtigen Stelle
            </strong>
            <button
              type="button"
              className="b-btn"
              onClick={() => {
                setOrder(null);
                setChecked(false);
                setRound((r) => r + 1);
              }}
            >
              <Icon name="shuffle" /> Nochmal
            </button>
          </>
        ) : (
          <button type="button" className="b-btn b-btn-primary" onClick={() => setChecked(true)}>
            <Icon name="check" /> Prüfen
          </button>
        )}
      </div>
    </div>
  );
}
