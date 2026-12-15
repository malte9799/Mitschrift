import { Icon } from '@/ui/Icon';
import type { Editor } from '@tiptap/react';
import { jumpTo, moveSection, outlineOf, shiftLevel } from './outline';
import { useEditable, useEditorTick } from './useEditable';

/** Gliederung der Notiz: alle Überschriften als Baum – Klick springt hin, Pfeile verschieben ganze Abschnitte. */
export function OutlineTab({ editor }: { editor: Editor }) {
  useEditorTick(editor);
  const editable = useEditable(editor);
  const items = outlineOf(editor);
  const sel = editor.state.selection.from;
  // Aktueller Abschnitt: letzte Überschrift vor dem Cursor.
  const current = [...items].reverse().find((i) => i.pos <= sel)?.pos;
  const top = Math.min(...items.map((i) => i.level), 3);

  if (items.length === 0) {
    return (
      <div className="c-outline">
        <p className="c-outline-empty">Noch keine Überschriften. Mit <kbd>/</kbd> oder dem Format-Tab legst du welche an – sie erscheinen hier als Gliederung.</p>
      </div>
    );
  }

  return (
    <div className="c-outline">
      <ul>
        {items.map((it) => {
          const siblings = items.filter((x) => x.topLevel);
          const canUp = editable && it.topLevel && (() => {
            const prev = [...siblings.slice(0, siblings.indexOf(it))].reverse().find((t) => t.level <= it.level);
            return !!prev && prev.level === it.level;
          })();
          const canDown = editable && it.topLevel && siblings.some((t) => t.pos === it.end && t.level === it.level);
          return (
            <li key={it.pos} className={it.pos === current ? 'is-current' : undefined} style={{ paddingLeft: (it.level - top) * 12 }}>
              <button type="button" className="c-outline-item" onClick={() => jumpTo(editor, it.pos)} title={it.text || 'Leere Überschrift'}>
                <span className="c-outline-level">H{it.level}</span>
                <span className="c-outline-text">{it.text || <em>leer</em>}</span>
              </button>
              {editable && (
                <span className="c-outline-actions">
                  <button type="button" aria-label="Abschnitt nach oben" disabled={!canUp} onClick={() => moveSection(editor, items, it, -1)}>
                    <Icon name="arrowUp" />
                  </button>
                  <button type="button" aria-label="Abschnitt nach unten" disabled={!canDown} onClick={() => moveSection(editor, items, it, 1)}>
                    <Icon name="arrowDown" />
                  </button>
                  <button type="button" aria-label="Ebene erhöhen (weiter nach links)" disabled={it.level <= 1} onClick={() => shiftLevel(editor, it.pos, -1)}>
                    <Icon name="outdent" />
                  </button>
                  <button type="button" aria-label="Ebene verringern (weiter nach rechts)" disabled={it.level >= 3} onClick={() => shiftLevel(editor, it.pos, 1)}>
                    <Icon name="indent" />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
