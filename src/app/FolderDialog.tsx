import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage } from '@/storage';
import { Icon } from '@/ui/Icon';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { tagColors } from './actions';
import { FolderIcon, folderColor } from './FolderIcon';
import { createFolder, moveNoteToFolder, updateFolder } from './folderActions';
import { folderDialogRequest, openFolderDialog, subscribeFolderDialog, type FolderDialogRequest } from './folderDialogStore';
import { DEFAULT_FOLDER_ICON, FOLDER_ICONS } from './folderIcons';
import { cleanFolderName, folderLabel, folderName, joinFolder, parentFolder } from './folders';

/** Was über dem Formular offen ist; beides liegt absolut darüber, damit der Dialog stehen bleibt. */
type Side = 'description' | 'icon';

/** Einmal im Layout einbinden: Dialog zum Anlegen und Bearbeiten eines Ordners. */
export function FolderDialogHost() {
  const req = useSyncExternalStore(subscribeFolderDialog, folderDialogRequest);
  return <AnimatePresence>{req && <FolderDialog key={req.path ?? 'neu'} req={req} onClose={() => openFolderDialog(null)} />}</AnimatePresence>;
}

function FolderDialog({ req, onClose }: { req: FolderDialogRequest; onClose: () => void }) {
  const editing = req.path !== undefined;
  const parent = req.path !== undefined ? parentFolder(req.path) : (req.parent ?? null);
  const [name, setName] = useState(req.path ? folderName(req.path) : '');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState(DEFAULT_FOLDER_ICON);
  const [color, setColor] = useState<string | undefined>();
  const [side, setSide] = useState<Side | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const iconRef = useRef<HTMLButtonElement>(null);
  const path = cleanFolderName(name);

  useEffect(() => {
    if (!req.path) return;
    void storage.listFolders().then((list) => {
      const def = list.find((f) => f.path === req.path);
      setDescription(def?.description ?? '');
      setIcon(def?.icon ?? DEFAULT_FOLDER_ICON);
      setColor(def?.color);
    });
  }, [req.path]);

  useFocusTrap(ref, true, () => nameRef.current);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopDialog(ref.current)) return;
      e.preventDefault();
      e.stopPropagation();
      // Esc schließt erst das offene Feld, dann den Dialog.
      if (side === 'icon') closeIcons();
      else if (side) setSide(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [side, onClose]);

  function closeIcons() {
    setSide(null);
    iconRef.current?.focus();
  }

  async function save() {
    if (!path || busy) return;
    setBusy(true);
    try {
      const def = {
        path: joinFolder(parent, path),
        ...(icon !== DEFAULT_FOLDER_ICON ? { icon } : {}),
        ...(color ? { color } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      };
      if (!(req.path !== undefined ? await updateFolder(req.path, def) : await createFolder(def))) return setError(`Hier gibt es schon einen Ordner „${path}“.`);
      for (const id of req.moveNotes ?? []) await moveNoteToFolder(id, def.path);
      onClose();
    } catch (err) {
      console.error('Ordner konnte nicht gespeichert werden', err);
      setError('Der Ordner ließ sich nicht speichern. Versuch es noch einmal.');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (s: Side) => setSide(side === s ? null : s);

  return (
    <motion.div className="dialog-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div ref={ref} className="folder-dialog" role="dialog" aria-modal="true" aria-label={editing ? 'Ordner bearbeiten' : 'Neuen Ordner erstellen'} onMouseDown={(e) => e.stopPropagation()}>
        <form
          className="dialog folder-form"
          style={side === 'description' ? { visibility: 'hidden' } : undefined}
          onMouseDown={(e) => {
            // Klick neben die Symbolauswahl schließt sie.
            if (side === 'icon' && !(e.target as HTMLElement).closest('.folder-symbol')) setSide(null);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Head title={editing ? 'Ordner bearbeiten' : 'Neuen Ordner erstellen'} onClose={onClose} />
          {parent && <p className="folder-parent">in {folderLabel(parent)}</p>}
          <div className="folder-title">
            <div className="folder-symbol">
              <button ref={iconRef} type="button" className={`folder-pick${side === 'icon' ? ' is-open' : ''}`} aria-label="Symbol wählen" title="Symbol wählen" aria-expanded={side === 'icon'} onClick={() => toggle('icon')}>
                <FolderIcon def={{ icon, color }} />
                <Icon name="chevron" />
              </button>
              {side === 'icon' && (
                <div className="folder-pop" role="group" aria-label="Symbol">
                  <IconPicker
                    value={icon}
                    color={color}
                    onPick={(key) => {
                      setIcon(key);
                      closeIcons();
                    }}
                  />
                </div>
              )}
            </div>
            <input
              ref={nameRef}
              className="b-pop-input folder-name"
              value={name}
              placeholder="Titel"
              aria-label="Titel"
              autoComplete="off"
              aria-invalid={!!error}
              onChange={(e) => {
                setName(e.target.value);
                setError('');
              }}
            />
          </div>
          {error && (
            <p className="folder-error" role="alert">
              {error}
            </p>
          )}
          <hr />
          <div className="folder-row">
            <span>Beschreibung</span>
            <button type="button" className="folder-desc" aria-expanded={side === 'description'} onClick={() => toggle('description')}>
              <span>{description.trim() || 'Beschreibung hinzufügen'}</span>
              <Icon name="chevron" />
            </button>
          </div>
          <ColorRow value={color} onPick={setColor} />
          <button type="submit" className="b-btn b-btn-primary folder-submit" disabled={!path || busy}>
            {editing ? 'Speichern' : 'Erstellen'}
          </button>
        </form>

        {side === 'description' && (
          <div className="dialog folder-side" role="group" aria-label="Beschreibung">
            <Head title="Beschreibung" onClose={() => setSide(null)} />
            <textarea className="b-pop-input folder-text" autoFocus value={description} aria-label="Beschreibung" placeholder="Beschreibung hinzufügen" onChange={(e) => setDescription(e.target.value)} />
            <button type="button" className="b-btn b-btn-primary folder-submit" onClick={() => setSide(null)}>
              Fertig
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}

function Head({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="folder-head">
      <h2>{title}</h2>
      <button type="button" className="folder-x" aria-label={`${title} schließen`} onClick={onClose}>
        <Icon name="x" />
      </button>
    </div>
  );
}

function IconPicker({ value, color, onPick }: { value: string; color?: string; onPick: (icon: string) => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase('de');
  const hits = Object.entries(FOLDER_ICONS).filter(([key, { words }]) => !q || words.includes(q) || key.toLowerCase().includes(q));
  return (
    <>
      <input className="b-pop-input folder-search" type="search" autoFocus value={query} placeholder="Symbole suchen" aria-label="Symbole suchen" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
      <div className="folder-icons" {...folderColor(color)}>
        {hits.map(([key, { icon: Glyph, words }]) => (
          <button key={key} type="button" className={key === value ? 'is-on' : ''} aria-pressed={key === value} aria-label={words.split(' ')[0]} title={words.split(' ')[0]} onClick={() => onPick(key)}>
            <Glyph strokeWidth={2} />
          </button>
        ))}
        {!hits.length && <p className="b-pop-empty">Kein Symbol gefunden.</p>}
      </div>
    </>
  );
}

function ColorRow({ value, onPick }: { value?: string; onPick: (color: string | undefined) => void }) {
  const custom = value?.startsWith('#') ? value : undefined;
  return (
    <div className="folder-colors" role="group" aria-label="Farbe">
      <button type="button" className={`folder-color is-none${!value ? ' is-on' : ''}`} aria-pressed={!value} aria-label="Keine Farbe" title="Keine Farbe" onClick={() => onPick(undefined)} />
      {tagColors.map((c) => (
        <button key={c.value} type="button" className={`folder-color${value === c.value ? ' is-on' : ''}`} data-color={c.value} aria-pressed={value === c.value} aria-label={c.label} title={c.label} onClick={() => onPick(c.value)} />
      ))}
      <label className={`folder-color is-custom${custom ? ' is-on' : ''}`} title="Eigene Farbe" {...folderColor(custom)}>
        <input type="color" aria-label="Eigene Farbe" value={custom ?? '#5b6cf0'} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  );
}
