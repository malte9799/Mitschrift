import { useEffect, useRef, useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { Popover } from '@/blocks/collection/Popover';
import { setChecked, startCheckDrag, syncCheckedEvents } from './taskCheck';
import { syncDueDate } from './taskDueDate';

/** „Mo., 13. Okt.“ – kurz genug für ein Badge neben dem Aufgabentext. */
function formatDue(date: string, time: string): string {
  const d = new Date(`${date}T${time || '00:00'}`);
  const day = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: 'short' });
  return time ? `${day}, ${time}` : day;
}

export function TaskDueItemView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const badgeRef = useRef<HTMLButtonElement>(null);
  const editable = editor.isEditable;
  const checked = !!node.attrs.checked;
  const dueDate = node.attrs.dueDate as string | null;
  const dueTime = (node.attrs.dueTime as string) || '';
  const eventId = node.attrs.eventId as string | null;

  const checkRef = useRef<HTMLLabelElement>(null);

  // Nativ statt per React: Das muss vor ProseMirrors eigenem mousedown laufen, sonst setzt der Klick
  // den Cursor um (und öffnet am Handy die Tastatur).
  useEffect(() => {
    const el = checkRef.current;
    if (!el) return;
    const keepFocus = (e: Event) => e.preventDefault();
    el.addEventListener('mousedown', keepFocus);
    return () => el.removeEventListener('mousedown', keepFocus);
  }, []);

  /** Nur Leertaste und Screenreader – Zeiger laufen über `startCheckDrag`. */
  function onKeyToggle(next: boolean) {
    const pos = getPos();
    if (pos === undefined) return;
    void syncCheckedEvents(editor, setChecked(editor, new Map([[pos, next]])));
  }

  async function applyDue(nextDate: string | null, nextTime: string) {
    const noteId = editor.storage.noteLink.currentId;
    // Ohne Notiz (Handbuch-Beispiele) nur anzeigen – kein echter Kalendertermin.
    if (!noteId) return void updateAttributes({ dueDate: nextDate, dueTime: nextTime });
    const nextEventId = await syncDueDate({
      eventId,
      title: node.textContent,
      dueDate: nextDate,
      dueTime: nextTime,
      noteId,
      completed: checked,
    });
    updateAttributes({ dueDate: nextDate, dueTime: nextTime, eventId: nextEventId });
  }

  return (
    <NodeViewWrapper as="li" className={`b-task-due${checked ? ' is-checked' : ''}`} data-checked={checked}>
      <label
        ref={checkRef}
        className="b-task-check"
        contentEditable={false}
        onPointerDown={(e) => {
          const pos = getPos();
          if (!editor.isEditable || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || pos === undefined) return;
          if (e.pointerType !== 'mouse') e.preventDefault();
          startCheckDrag(editor, pos, e.nativeEvent);
        }}
        // Der Klick nach dem Zeiger darf nicht noch einmal umschalten.
        onClick={(e) => {
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        }}
      >
        <input type="checkbox" checked={checked} onChange={(e) => onKeyToggle(e.target.checked)} disabled={!editable} />
        <span />
      </label>
      <div className="b-task-due-body">
        {/* Vor dem Text: schwebt rechts neben der ersten Zeile, Unteraufgaben behalten die volle Breite. */}
        {editable ? (
          <button
            type="button"
            ref={badgeRef}
            className={`b-task-due-badge${dueDate ? ' is-set' : ''}${pickerAnchor ? ' is-open' : ''}`}
            contentEditable={false}
            // Fokus im Text lassen: Sonst verschwindet der Knopf der Cursor-Zeile noch vor dem Klick.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPickerAnchor(badgeRef.current)}
          >
            <Icon name={dueDate ? 'calendar' : 'clock'} />
            {dueDate ? formatDue(dueDate, dueTime) : 'Fällig …'}
          </button>
        ) : (
          dueDate && (
            <span className="b-task-due-badge is-set is-readonly" contentEditable={false}>
              <Icon name="calendar" />
              {formatDue(dueDate, dueTime)}
            </span>
          )
        )}
        <NodeViewContent as="div" />
      </div>
      {pickerAnchor && (
        <Popover anchor={pickerAnchor} onClose={() => setPickerAnchor(null)} className="b-task-due-pop">
          <label className="b-pop-label" htmlFor={`due-date-${getPos()}`}>
            Fälligkeitsdatum
          </label>
          <input
            id={`due-date-${getPos()}`}
            type="date"
            value={dueDate ?? ''}
            onChange={(e) => void applyDue(e.target.value || null, dueTime)}
          />
          <input type="time" value={dueTime} disabled={!dueDate} onChange={(e) => void applyDue(dueDate, e.target.value)} />
          {dueDate && (
            <button
              type="button"
              className="b-pop-remove"
              onClick={() => {
                void applyDue(null, '');
                setPickerAnchor(null);
              }}
            >
              Datum entfernen
            </button>
          )}
        </Popover>
      )}
    </NodeViewWrapper>
  );
}
