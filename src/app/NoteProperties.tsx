import { useMemo, useState } from 'react';
import { Icon } from '@/ui/Icon';
import type { Note, PropertyDef, PropValue } from '@/storage';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import { saveProperties, useProperties } from '@/hooks/useProperties';
import { CollectionCell } from '@/blocks/collection/CollectionCell';
import { FieldForm } from '@/blocks/collection/FieldMenu';
import { Popover } from '@/blocks/collection/Popover';
import { cellValue } from '@/blocks/collection/compute';
import { changeFieldType, fieldIconOf, uid, type CellValue, type Field } from '@/blocks/collection/model';
import { applyNotesChange, buildNotesCollection } from '@/blocks/noteCollection/virtual';
import { confirmDialog } from '@/ui/Dialog';

interface NotePropertiesProps {
  note: Note;
  readOnly?: boolean;
  onChange: (props: Record<string, PropValue>) => void;
}

/**
 * Eigenschaften unter dem Titel: benannte, typisierte Werte (Text, Zahl, Datum, Auswahl, Verknüpfung …). Die Definitionen
 * gelten für alle Notizen; welche Eigenschaften eine Notiz zeigt, steht in ihr selbst. In der Notizen-Datenbank
 * erscheinen sie als Spalten.
 */
export function NoteProperties({ note, readOnly, onChange }: NotePropertiesProps) {
  const defs = useProperties();
  const notes = useNotes();
  const tags = useTags();
  const [menu, setMenu] = useState<{ kind: 'add' | 'new' | 'edit'; anchor: HTMLElement; id?: string } | null>(null);

  const virtual = useMemo(() => (notes && tags && defs ? buildNotesCollection(notes, tags, defs) : null), [notes, tags, defs]);
  if (!defs || !virtual) return null;

  const props = note.props ?? {};
  const shown = defs.filter((d) => d.id in props);
  const hidden = defs.filter((d) => !(d.id in props));
  if (readOnly && shown.length === 0) return null;

  const sheet = virtual.sheets[0];
  // Die Notiz selbst ist eventuell neuer als die Liste (ungespeicherte Eingaben): ihre Werte gelten.
  const row = { ...(sheet.rows.find((r) => r.id === note.id) ?? { id: note.id, cells: {} }), cells: { ...(sheet.rows.find((r) => r.id === note.id)?.cells ?? {}), ...props } };
  const valueOf = (f: Field): CellValue => cellValue(f, row, sheet, [virtual]);
  const setValue = (id: string, value: PropValue) => onChange({ ...props, [id]: value });
  const remove = (id: string) => {
    const next = { ...props };
    delete next[id];
    onChange(next);
  };

  async function create(field: Field) {
    await saveProperties([...defs!, field]);
    onChange({ ...props, [field.id]: null });
  }

  /** Definition ändern; bei neuem Typ werden die Werte aller Notizen umgewandelt. */
  async function update(field: Field) {
    const old = defs!.find((d) => d.id === field.id);
    if (!old) return;
    const prev = virtual!;
    let nextSheet = sheet;
    if (old.type !== field.type) nextSheet = changeFieldType(sheet, field.id, field.type);
    nextSheet = { ...nextSheet, fields: nextSheet.fields.map((f) => (f.id === field.id ? { ...field } : f)) };
    await applyNotesChange(prev, { ...prev, sheets: [nextSheet] }, tags!);
  }

  async function destroy(id: string) {
    const def = defs!.find((d) => d.id === id);
    const ok = await confirmDialog(`Eigenschaft „${def?.name || 'Ohne Namen'}“ für alle Notizen entfernen? Die Werte bleiben in den Notizen gespeichert, werden aber nicht mehr angezeigt.`, {
      confirmLabel: 'Entfernen',
      danger: true,
    });
    if (!ok) return;
    await saveProperties(defs!.filter((d) => d.id !== id));
    setMenu(null);
  }

  const editing = menu?.kind === 'edit' ? defs.find((d) => d.id === menu.id) : undefined;

  return (
    <div className="note-props" aria-label="Eigenschaften">
      {shown.map((def) => (
        <div key={def.id} className="note-prop">
          <button type="button" className="note-prop-name" disabled={readOnly} onClick={(e) => setMenu({ kind: 'edit', anchor: e.currentTarget, id: def.id })} title="Eigenschaft bearbeiten">
            <Icon name={fieldIconOf(def)} />
            <span>{def.name || 'Ohne Namen'}</span>
          </button>
          <div className="note-prop-value">
            <CollectionCell
              field={def}
              value={valueOf(def)}
              editable={!readOnly && def.type !== 'formula' && def.type !== 'rollup'}
              primary={false}
              onChange={(v) => setValue(def.id, v as PropValue)}
              onFieldChange={(f) => void update(f)}
              all={[virtual]}
            />
          </div>
          {!readOnly && (
            <button type="button" className="note-prop-remove" onClick={() => remove(def.id)} aria-label={`${def.name || 'Eigenschaft'} aus dieser Notiz entfernen`} title="Aus dieser Notiz entfernen">
              <Icon name="x" />
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <button type="button" className={`note-props-add${menu && menu.kind !== 'edit' ? ' active' : ''}`} onClick={(e) => setMenu(menu && menu.kind !== 'edit' ? null : { kind: 'add', anchor: e.currentTarget })}>
          <Icon name="plus" />
          <span>Eigenschaft</span>
        </button>
      )}

      {menu?.kind === 'add' && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} className="b-fieldmenu">
          <div className="b-pop-list">
            {hidden.length > 0 && <p className="b-pop-label">Vorhandene</p>}
            {hidden.map((d) => (
              <button
                key={d.id}
                type="button"
                className="b-pop-item"
                onClick={() => {
                  onChange({ ...props, [d.id]: null });
                  setMenu(null);
                }}
              >
                <Icon name={fieldIconOf(d)} className="b-pop-icon" /> {d.name || 'Ohne Namen'}
              </button>
            ))}
            <button type="button" className="b-pop-item" onClick={() => setMenu({ kind: 'new', anchor: menu.anchor })}>
              <Icon name="plus" className="b-pop-icon" /> Neue Eigenschaft …
            </button>
          </div>
        </Popover>
      )}
      {menu?.kind === 'new' && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} className="b-fieldmenu">
          <FieldForm
            field={{ id: uid(), name: '', type: 'text' }}
            mode="add"
            all={[virtual]}
            sheet={sheet}
            onSubmit={(f) => {
              void create(f);
              setMenu(null);
            }}
            onCancel={() => setMenu(null)}
          />
        </Popover>
      )}
      {menu?.kind === 'edit' && editing && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} className="b-fieldmenu">
          <FieldForm
            field={editing as PropertyDef}
            mode="edit"
            all={[virtual]}
            sheet={sheet}
            onSubmit={(f) => {
              void update(f);
              setMenu(null);
            }}
            onCancel={() => setMenu(null)}
          />
          <button type="button" className="b-pop-item is-danger" onClick={() => void destroy(editing.id)}>
            <Icon name="trash" className="b-pop-icon" /> Für alle Notizen entfernen
          </button>
        </Popover>
      )}
    </div>
  );
}
