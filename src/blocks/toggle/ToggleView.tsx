import { useEffect, useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, BarSep, setBarSticky, useBarSubmenu, useBlockBar } from '@/editor/BlockBar';
import { setBlockSelection } from '@/editor/BlockSelection';

const learnModes = [
  { quiz: true, label: 'Frage mit Antwort', hint: 'Im Lernmodus zugeklappt, Antwort zum Aufdecken' },
  { quiz: false, label: 'Normal aufklappbar', hint: 'Im Lernmodus so offen oder zu wie hier' },
] as const;

export function ToggleView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  const quiz = node.attrs.quiz !== false;
  const initial = () => (editable || !quiz ? (node.attrs.open as boolean) : false);
  const [open, setOpen] = useState<boolean>(initial);
  const bar = useBlockBar(editor, getPos);
  const menu = useBarSubmenu(editor, {
    icon: quiz ? 'quiz' : 'toggle',
    label: 'Verhalten im Lernmodus',
    text: quiz ? 'Frage' : 'Normal',
    popoverClassName: 'c-toggle-pop',
  });

  useEffect(() => {
    setOpen(initial());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Modus-/Optionswechsel zurücksetzen
  }, [editable, quiz]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (editable) updateAttributes({ open: next });
  }

  function unwrap() {
    const pos = getPos();
    if (pos === undefined) return;
    setBarSticky(editor, null);
    setBlockSelection(editor, []);
    editor.chain().focus().unwrapToggle(pos).run();
  }

  const summary = node.attrs.summary as string;

  return (
    // Kein data-interactive: Titel und Inhalt folgen der normalen Block-Auswahl (erster Klick markiert).
    <NodeViewWrapper className={`b-toggle${open ? ' is-open' : ''}`}>
      {bar.render(
        <>
          {menu.button}
          <BarSep />
          <BarButton icon="paragraph" label="Aufklappen aufheben" text="Aufheben" onClick={unwrap} />
        </>,
      )}
      {menu.submenu(
        <div className="b-pop-list">
          {learnModes.map((m) => (
            <button
              key={m.label}
              type="button"
              className={`b-pop-item${m.quiz === quiz ? ' is-active' : ''}`}
              onClick={() => {
                updateAttributes({ quiz: m.quiz });
                menu.close();
              }}
            >
              <Icon name={m.quiz ? 'quiz' : 'toggle'} className="b-pop-icon" />
              <span className="c-toggle-mode">
                {m.label}
                <small>{m.hint}</small>
              </span>
              {m.quiz === quiz && <Icon name="check" className="b-pop-check" />}
            </button>
          ))}
        </div>,
      )}
      <div className="b-toggle-head" contentEditable={false}>
        <button type="button" className="b-toggle-chevron" onClick={toggle} aria-expanded={open} aria-label={open ? 'Zuklappen' : 'Aufklappen'}>
          <Icon name="chevron" />
        </button>
        {editable ? (
          <input
            className="b-toggle-summary"
            value={summary}
            placeholder={quiz ? 'Frage …' : 'Titel …'}
            onChange={(e) => updateAttributes({ summary: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                e.preventDefault();
                if (!open) toggle();
                // Cursor in den ersten Absatz des Inhalts setzen.
                requestAnimationFrame(() => {
                  const pos = editor.view.posAtDOM(e.currentTarget.closest('.b-toggle')!.querySelector('[data-node-view-content]')!, 0);
                  editor.chain().focus().setTextSelection(pos + 1).run();
                });
              } else if (e.key === 'Backspace' && !summary && e.currentTarget.selectionStart === 0) {
                // Leerer Titel + Rücktaste: Aufklappen wieder auflösen, Inhalt bleibt.
                e.preventDefault();
                unwrap();
              }
            }}
          />
        ) : (
          <button type="button" className="b-toggle-summary" onClick={toggle}>
            {summary || 'Aufklappen'}
            {quiz && !open && <span className="b-toggle-hint">Antwort zeigen</span>}
          </button>
        )}
      </div>
      <div className="b-toggle-body" aria-hidden={!open}>
        <NodeViewContent className="b-toggle-content" />
      </div>
    </NodeViewWrapper>
  );
}
