import { useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { AutoTextarea } from '@/ui/AutoTextarea';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { emptyFree, type FreeQuestion } from './nodes';

const norm = (s: string) => s.toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const keywordsOf = (q: FreeQuestion) => q.keywords.split(/[,;\n]/).map((k) => k.trim()).filter(Boolean);

export function FreetextView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const questions = node.attrs.questions as FreeQuestion[];
  const set = (questions: FreeQuestion[]) => updateAttributes({ questions });
  return (
    <NodeViewWrapper className="b-block b-exam" data-interactive="">
      {bar.render(<BarButton icon="plus" label="Frage hinzufügen" text="Frage" onClick={() => set([...questions, emptyFree()])} />)}
      <div contentEditable={false}>
        <div className="b-block-head">
          <span className="b-block-badge">
            <Icon name="pencil" /> Freitext
          </span>
          <span className="b-block-meta">{questions.length === 1 ? '1 Frage' : `${questions.length} Fragen`}</span>
        </div>
        {editable ? (
          <div className="b-exam-edit">
            {questions.map((q, i) => {
              const patch = (p: Partial<FreeQuestion>) => set(questions.map((x, j) => (j === i ? { ...x, ...p } : x)));
              return (
                <div key={i} className="b-quiz-q">
                  <div className="b-quiz-q-head">
                    <span className="b-cards-num">{i + 1}</span>
                    <input className="b-quiz-question" value={q.question} placeholder="Frage" onChange={(e) => patch({ question: e.target.value })} />
                    <button type="button" className="b-icon-btn" aria-label="Frage entfernen" disabled={questions.length === 1} onClick={() => set(questions.filter((_, j) => j !== i))}>
                      <Icon name="trash" />
                    </button>
                  </div>
                  <AutoTextarea value={q.sample} placeholder="Musterlösung" onChange={(e) => patch({ sample: e.target.value })} />
                  <input className="b-quiz-why" value={q.keywords} placeholder="Stichwörter, durch Komma getrennt (optional) – werden in der Antwort gesucht" onChange={(e) => patch({ keywords: e.target.value })} />
                </div>
              );
            })}
            <button type="button" className="b-add-btn" onClick={() => set([...questions, emptyFree()])}>
              <Icon name="plus" /> Frage hinzufügen
            </button>
          </div>
        ) : (
          <FreetextPlayer questions={questions} />
        )}
      </div>
    </NodeViewWrapper>
  );
}

function FreetextPlayer({ questions }: { questions: FreeQuestion[] }) {
  const usable = questions.filter((q) => q.question.trim());
  const [pos, setPos] = useState(0);
  const [answer, setAnswer] = useState('');
  const [shown, setShown] = useState(false);

  if (usable.length === 0) return <p className="b-empty">Noch keine Fragen – im Bearbeiten-Modus welche anlegen.</p>;
  const q = usable[Math.min(pos, usable.length - 1)];
  const keys = keywordsOf(q);
  const text = norm(answer);
  const hits = keys.filter((k) => text.includes(norm(k)));

  return (
    <div className="b-free">
      <p className="b-quiz-counter">
        Frage {Math.min(pos, usable.length - 1) + 1} von {usable.length}
      </p>
      <h4 className="b-quiz-title">{q.question}</h4>
      <AutoTextarea value={answer} placeholder="Deine Antwort …" readOnly={shown} onChange={(e) => setAnswer(e.target.value)} />
      {!shown ? (
        <div className="b-exam-actions">
          <button type="button" className="b-btn b-btn-primary" onClick={() => setShown(true)}>
            Musterlösung zeigen
          </button>
        </div>
      ) : (
        <div className="b-free-sample">
          {keys.length > 0 && (
            <p className="b-free-keys">
              {keys.map((k) => (
                <span key={k} className={`b-chip${hits.includes(k) ? ' is-ok' : ' is-miss'}`}>
                  {hits.includes(k) ? '✓' : '○'} {k}
                </span>
              ))}
              <span className="b-exam-hint">
                {hits.length} von {keys.length} Stichwörtern in deiner Antwort
              </span>
            </p>
          )}
          <p className="b-free-label">Musterlösung</p>
          <p className="b-free-text">{q.sample || '–'}</p>
          <div className="b-exam-actions">
            {pos + 1 < usable.length ? (
              <button
                type="button"
                className="b-btn"
                onClick={() => {
                  setPos(pos + 1);
                  setAnswer('');
                  setShown(false);
                }}
              >
                Weiter
              </button>
            ) : (
              <button
                type="button"
                className="b-btn"
                onClick={() => {
                  setPos(0);
                  setAnswer('');
                  setShown(false);
                }}
              >
                <Icon name="swap" /> Von vorn
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
