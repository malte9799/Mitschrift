import type { CalendarEvent, CardReview, FolderDef, Note, NoteConflict, NoteVersion, PropertyDef, NotePatch, Snippet, StorageAdapter, StorageDump, StoredFile, Tag, Term, TrashedNote } from '../types';
import { emitConflictsChanged, emitExternalChange, emitStorageError, type ExternalChange } from '../changes';
import { liftedPlace } from '../place';
import { buildMirror } from './mirror';
import type { VaultFs } from './fs';
import { pathId } from './pathId';

/**
 * Speicher in einem vom Nutzer gewählten Ordner, ähnlich wie ein Obsidian-Vault. Den Dateizugriff liefert
 * ein {@link VaultFs} – im Browser die File System Access API, in der App das Dateisystem von Tauri:
 *
 *   Ordner/
 *   ├─ Titel.md                ← lesbarer Markdown-Spiegel mit Frontmatter (wird nie zurückgelesen)
 *   ├─ Anhänge/                ← Bilder und Dateien unter ihrem Originalnamen
 *   └─ .mitschrift/            ← alles, was nur Mitschrift braucht:
 *      ├─ notizen/Titel.mitschrift.json   ← eine Notiz, verlustfrei (Quelle der Wahrheit)
 *      └─ tags.json, glossar.json …        ← Tags, Glossar, Termine, Snippets, Anhang-Index
 *
 * So liegen im sichtbaren Ordner nur die Markdown-Dateien und Unterordner. Frühere Ordner hatten die
 * `.mitschrift.json` direkt neben der `.md`; solche Dateien zieht {@link scan} beim Abgleich nach `notizen/` um.
 *
 * Alles wird beim Öffnen einmal eingelesen und im Speicher gehalten; Änderungen gehen sofort in die Dateien.
 * Änderungen von außen meldet `VaultFs.watch` (wo vorhanden), sonst Polling.
 */

export const NOTE_EXT = '.mitschrift.json';
const MIRROR_EXT = '.md';
const META_DIR = '.mitschrift';
const FILES_DIR = 'Anhänge';
const NOTES_DIR = `${META_DIR}/notizen`;
const VERSIONS_DIR = `${META_DIR}/verlauf`;
const versionsPath = (noteId: string) => `${VERSIONS_DIR}/${noteId.replace(/[^\w-]/g, '_')}.json`;
/** Verknüpfung dieses Ordners mit einem Sync-Bereich: `{ "spaceId": "…" }`. Liegt im Ordner, überlebt also Umbenennen und Verschieben. */
export const SYNC_LINK_PATH = `${META_DIR}/sync.json`;
const SHARES_PATH = `${META_DIR}/shares.json`;
const notePath = (stem: string) => `${NOTES_DIR}/${stem}${NOTE_EXT}`;

const META = {
  tags: 'tags.json',
  snippets: 'snippets.json',
  terms: 'glossar.json',
  events: 'termine.json',
  files: 'anhaenge.json',
  trash: 'papierkorb.json',
  properties: 'eigenschaften.json',
  reviews: 'lernstand.json',
  folders: 'ordner.json',
  imported: 'import.json',
} as const;
type MetaKey = keyof typeof META;

/** Inhalt einer `.mitschrift.json`. `content` ist das Tiptap-JSON als Objekt (lesbarer als ein String im String). */
interface NoteFile extends Omit<Note, 'content'> {
  format: 'mitschrift-note';
  version: 1;
  content: unknown;
}

/** Eine Notiz-Datei beim Einlesen; `text` fehlt, wenn sie unverändert war und nicht neu gelesen wurde. */
interface Candidate {
  stem: string;
  path: string;
  note: Note;
  text: string | undefined;
}

interface FileEntry {
  id: string;
  /** Pfad relativ zum Ordner, z. B. `Anhänge/foto.png`. */
  path: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

export interface FolderAdapter extends StorageAdapter {
  readonly folderName: string;
  /** Beginnt, den Ordner auf Änderungen von außen zu beobachten. */
  watch(): () => void;
  /** Pfade der Markdown-Dateien, die schon als Notizen übernommen wurden (`.mitschrift/import.json`). */
  readonly importedPaths: ReadonlySet<string>;
  /** Merkt Pfade als übernommen. Ihre Notizen bekommen keinen Markdown-Spiegel (das Original liegt ja schon im Ordner). */
  markImported(paths: string[], save: boolean): Promise<void>;
  /** Dateinamen im Wurzelordner (klein geschrieben), die Spiegel vorhandener Notizen sind – alles andere sind fremde Dokumente. */
  mirrorNames(): Set<string>;
  /** IDs der gespeicherten Anhänge. */
  fileIds(): string[];
  /** Bereich, mit dem dieser Ordner synchronisiert wird (`.mitschrift/sync.json`); `null` ohne Sync. */
  readSyncLink(): Promise<{ spaceId: string } | null>;
  /** Setzt oder (mit `null`) entfernt die Verknüpfung. */
  writeSyncLink(link: { spaceId: string } | null): Promise<void>;
  /** Bereich, der beim Ausschalten („Cloud-Kopie behalten“) zurückblieb – beim erneuten Einschalten wird er wieder verbunden statt einen zweiten anzulegen. */
  readKeptSpace(): Promise<string | null>;
  writeKeptSpace(spaceId: string | null): Promise<void>;
  /** Welche Notizen dieses Ordners geteilt werden (`.mitschrift/shares.json`, Text; Inhalt gehört `sync/shareRegistry.ts`). */
  readSharesFile(): Promise<string | null>;
  writeSharesFile(text: string | null): Promise<void>;
  /** Hält den Abgleich mit dem Ordner an (`true`) oder lässt ihn wieder zu – während eines Imports. */
  holdScan(on: boolean): void;
}

/** Dateiname aus dem Titel – ohne Zeichen, die macOS/Windows/Sync-Dienste stören. */
function stemFor(title: string) {
  const s = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 100)
    .trim();
  return s || 'Ohne Titel';
}

/** Führt `fn` für alle Einträge aus, höchstens `limit` gleichzeitig. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toNoteFile(note: Note): NoteFile {
  let content: unknown = note.content;
  if (note.content) {
    try {
      content = JSON.parse(note.content);
    } catch {
      // Kein JSON – als String ablegen.
    }
  }
  const { content: _c, ...rest } = note;
  return { format: 'mitschrift-note', version: 1, ...rest, content };
}

function fromNoteFile(data: unknown): Note | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Partial<NoteFile>;
  if (typeof d.id !== 'string' || !d.id) return null;
  const now = Date.now();
  return {
    id: d.id,
    title: typeof d.title === 'string' ? d.title : '',
    content: d.content == null || d.content === '' ? '' : typeof d.content === 'string' ? d.content : JSON.stringify(d.content),
    folder: d.folder ?? null,
    parentId: d.parentId ?? null,
    tags: Array.isArray(d.tags) ? d.tags.filter((t): t is string => typeof t === 'string') : [],
    starred: !!d.starred,
    ...(d.template ? { template: true } : {}),
    ...(d.props && typeof d.props === 'object' && !Array.isArray(d.props) ? { props: d.props } : {}),
    createdAt: typeof d.createdAt === 'number' ? d.createdAt : now,
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : now,
  };
}

const extFromMime: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'application/pdf': 'pdf',
};

export async function openFolderAdapter(fs: VaultFs): Promise<FolderAdapter> {
  // ---------- Zustand im Speicher ----------
  const notes = new Map<string, Note>();
  /** Notiz-ID → Dateiname ohne Endung („Titel“, „Titel 2“). */
  const stems = new Map<string, string>();
  let tags: Tag[] = [];
  let snippets: Snippet[] = [];
  let terms: Term[] = [];
  let events: CalendarEvent[] = [];
  let files: FileEntry[] = [];
  let properties: PropertyDef[] = [];
  let reviews: CardReview[] = [];
  /** Angelegte Ordner (innerhalb von Mitschrift, keine Ordner auf der Festplatte). */
  let folders: FolderDef[] = [];
  /** Aus Markdown-Dateien des Ordners übernommene Notizen: Pfad → fest, ID und Spiegel-Verzicht folgen daraus. */
  const importedPaths = new Set<string>();
  const importedIds = new Set<string>();
  let scanHold = 0;
  /** Abweichende Fassungen derselben Notiz (Sync-Konflikte), nach Dateiname. */
  let conflicts = new Map<string, NoteConflict>();
  /** Gelöschte Notizen (samt Inhalt) – liegen in `.mitschrift/papierkorb.json`, nicht mehr als eigene Datei im Ordner. */
  let trash: TrashedNote[] = [];
  /** Alle Dateinamen im Wurzelordner (klein geschrieben – macOS unterscheidet nicht). */
  const rootNames = new Set<string>();
  /** Alle Dateinamen in `.mitschrift/notizen/` (klein geschrieben). */
  const noteNames = new Set<string>();
  /** Dateinamen, die beim letzten Einlesen tatsächlich im Wurzelordner lagen. */
  let scannedNames = new Set<string>();
  /** Pfad → lastModified, wie zuletzt gelesen/geschrieben; erkennt Änderungen von außen. */
  const stamps = new Map<string, number>();
  /** Pfad → zuletzt gelesener/geschriebener Text; trennt echte Änderungen von bloßem Neu-Speichern. */
  const texts = new Map<string, string>();

  // ---------- Dateizugriff ----------
  let pendingWrites = 0;
  /** Schreibvorgänge pro Pfad nacheinander – zwei `createWritable` auf dieselbe Datei vertragen sich nicht. */
  const queues = new Map<string, Promise<void>>();
  /**
   * Fehler werden gemeldet *und* an den Aufrufer weitergegeben – sonst hielte er einen
   * gescheiterten Schreibvorgang für gelungen (z. B. alte Datei nach dem Umbenennen löschen).
   * Die Warteschlange selbst läuft nach einem Fehler weiter.
   */
  function enqueue(path: string, job: () => Promise<void>): Promise<void> {
    pendingWrites++;
    const done = (queues.get(path) ?? Promise.resolve())
      .then(job)
      .catch((err: unknown) => {
        console.error(`Mitschrift: ${path} konnte nicht geschrieben werden`, err);
        emitStorageError(err);
        throw err;
      })
      .finally(() => {
        pendingWrites--;
        if (queues.get(path) === settled) queues.delete(path);
      });
    const settled = done.catch(() => undefined);
    queues.set(path, settled);
    return done;
  }

  /** Welche Namensliste ein Pfad betrifft: Wurzelordner, Notizen-Ordner oder keine. */
  function nameSet(path: string) {
    if (!path.includes('/')) return rootNames;
    if (path.startsWith(`${NOTES_DIR}/`) && !path.slice(NOTES_DIR.length + 1).includes('/')) return noteNames;
    return undefined;
  }
  const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

  function write(path: string, data: string | Blob) {
    if (typeof data === 'string') texts.set(path, data);
    return enqueue(path, async () => {
      stamps.set(path, await fs.write(path, data));
      nameSet(path)?.add(baseName(path));
    });
  }

  function remove(path: string) {
    texts.delete(path);
    stamps.delete(path);
    nameSet(path)?.delete(baseName(path));
    return enqueue(path, () => fs.remove(path));
  }

  const json = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;

  // ---------- Notizen ----------
  /** Freier Dateiname für eine Notiz – kollidiert weder mit anderen Notizen noch mit fremden Dateien im Ordner. */
  function allocStem(id: string, title: string) {
    const base = stemFor(title);
    const own = stems.get(id);
    const free = (stem: string) => {
      if (stem === own) return true;
      const lower = stem.toLowerCase();
      return !noteNames.has(lower + NOTE_EXT) && !rootNames.has(lower + MIRROR_EXT);
    };
    if (free(base)) return base;
    for (let i = 2; ; i++) if (free(`${base} ${i}`)) return `${base} ${i}`;
  }

  /** Frühere Dateinamen umbenannter Notizen, die erst nach erfolgreichem Schreiben weg dürfen. */
  const staleStems = new Map<string, Set<string>>();

  /** Passt der bisherige Dateiname noch zum Titel („Titel“ oder „Titel 3“)? */
  const stemMatches = (stem: string, title: string) => new RegExp(`^${escapeRegExp(stemFor(title))}( \\d+)?$`, 'i').test(stem);

  function persistNote(note: Note) {
    const prev = stems.get(note.id);
    let stem = prev;
    if (!stem || !stemMatches(stem, note.title)) {
      stem = allocStem(note.id, note.title);
      stems.set(note.id, stem);
      // Reservieren, bevor die Datei geschrieben ist – sonst bekämen zwei schnelle Notizen denselben Namen.
      noteNames.add((stem + NOTE_EXT).toLowerCase());
      rootNames.add((stem + MIRROR_EXT).toLowerCase());
    }
    if (prev && prev !== stem) {
      // Umbenannt: alte Dateien merken und erst entfernen, wenn die neue sicher liegt.
      const old = staleStems.get(note.id) ?? new Set<string>();
      old.add(prev);
      old.delete(stem);
      staleStems.set(note.id, old);
    }
    const target = stem;
    const done = write(notePath(stem), json(toNoteFile(note)));
    void done
      .then(() => {
        const old = staleStems.get(note.id);
        if (!old?.size || stems.get(note.id) !== target) return;
        staleStems.delete(note.id);
        return Promise.all([...old].flatMap((s) => [remove(notePath(s)), remove(s + MIRROR_EXT)]));
      })
      // Schreiben fehlgeschlagen: alte Datei bleibt liegen – der nächste erfolgreiche Durchlauf räumt auf.
      .catch(() => undefined);
    scheduleMirror(note.id);
    return done;
  }

  function dropNote(id: string) {
    const stem = stems.get(id);
    const old = [...(staleStems.get(id) ?? [])];
    notes.delete(id);
    stems.delete(id);
    staleStems.delete(id);
    mirrorTimers.delete(id);
    const all = stem ? [stem, ...old] : old;
    if (all.length) return Promise.all(all.flatMap((s) => [remove(notePath(s)), remove(s + MIRROR_EXT)])).then(() => undefined);
  }

  // ---------- Markdown-Spiegel ----------
  const mirrorTimers = new Map<string, ReturnType<typeof setTimeout>>();
  function scheduleMirror(id: string, delay = 1500) {
    // Aus einer Markdown-Datei übernommen: Das Original liegt schon im Ordner, ein Spiegel wäre eine Kopie daneben.
    if (importedIds.has(id)) return;
    clearTimeout(mirrorTimers.get(id));
    mirrorTimers.set(
      id,
      setTimeout(() => {
        mirrorTimers.delete(id);
        const note = notes.get(id);
        const stem = stems.get(id);
        if (!note || !stem) return;
        buildMirror(note, { tags, files, properties, sourceName: notePath(stem) })
          .then((md) => (stems.get(id) === stem && texts.get(stem + MIRROR_EXT) !== md ? write(stem + MIRROR_EXT, md) : undefined))
          .catch((err) => console.warn('Mitschrift: Markdown-Spiegel fehlgeschlagen', err));
      }, delay),
    );
  }
  /** Tags heißen im Spiegel mit Namen – nach einer Umbenennung alle neu schreiben. */
  function remirrorAll() {
    let i = 0;
    for (const id of notes.keys()) scheduleMirror(id, 1500 + i++ * 20);
  }

  // ---------- Metadaten (.mitschrift/*.json) ----------
  const metaPath = (key: MetaKey) => `${META_DIR}/${META[key]}`;
  function saveMeta(key: MetaKey) {
    const data = { tags, snippets, terms, events, files, trash, properties, reviews, folders, imported: [...importedPaths] }[key];
    return write(metaPath(key), json(data));
  }

  async function loadMeta(key: MetaKey, force: boolean): Promise<boolean> {
    const path = metaPath(key);
    const modified = await fs.modified(path);
    if (modified === undefined) return false;
    if (!force && stamps.get(path) === modified) return false;
    const f = await fs.read(path);
    if (!f) return false;
    const text = await f.blob.text();
    stamps.set(path, f.lastModified);
    if (!force && texts.get(path) === text) return false;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      console.warn(`Mitschrift: ${path} ist kein gültiges JSON – übersprungen.`);
      return false;
    }
    if (!Array.isArray(data)) return false;
    texts.set(path, text);
    if (key === 'tags') tags = data as Tag[];
    else if (key === 'snippets') snippets = data as Snippet[];
    else if (key === 'terms') terms = data as Term[];
    else if (key === 'events') events = data as CalendarEvent[];
    else if (key === 'trash') trash = data as TrashedNote[];
    else if (key === 'properties') properties = data as PropertyDef[];
    else if (key === 'reviews') reviews = data as CardReview[];
    else if (key === 'folders') folders = (data as FolderDef[]).filter((f) => typeof f?.path === 'string' && !!f.path);
    else if (key === 'imported') {
      for (const path of data as string[]) {
        importedPaths.add(path);
        importedIds.add(pathId('note', path));
      }
    } else files = data as FileEntry[];
    return true;
  }

  // ---------- Versionsverlauf (.mitschrift/verlauf/<id>.json) ----------
  /** Notiz-ID → Stände, neueste zuerst; wird je Notiz beim ersten Zugriff gelesen. */
  const versions = new Map<string, NoteVersion[]>();
  async function loadVersions(noteId: string): Promise<NoteVersion[]> {
    const cached = versions.get(noteId);
    if (cached) return cached;
    let list: NoteVersion[] = [];
    try {
      const f = await fs.read(versionsPath(noteId));
      const data: unknown = f ? JSON.parse(await f.blob.text()) : [];
      if (Array.isArray(data)) list = (data as NoteVersion[]).filter((v) => v && typeof v.at === 'number' && typeof v.content === 'string');
    } catch {
      console.warn(`Mitschrift: Verlauf von ${noteId} ist nicht lesbar – wird neu begonnen.`);
    }
    list.sort((a, b) => b.at - a.at);
    versions.set(noteId, list);
    return list;
  }

  // ---------- Einlesen / Abgleich ----------
  let scanning = false;

  /**
   * Zieht eine Notiz-Datei aus dem Wurzelordner (alter Aufbau, oder von einem Gerät mit älterer Version)
   * nach `.mitschrift/notizen/`. Liegt dort schon eine neuere Fassung, gewinnt diese. Die alte Datei wird
   * erst entfernt, wenn die neue sicher geschrieben ist.
   */
  async function moveLegacyNote(name: string) {
    const stem = name.slice(0, -NOTE_EXT.length);
    const target = notePath(stem);
    try {
      const src = await fs.read(name);
      if (!src) return;
      const existing = await fs.modified(target);
      if (existing === undefined || src.lastModified > existing) await fs.write(target, src.blob);
      await fs.remove(name);
    } catch (err) {
      console.warn(`Mitschrift: ${name} konnte nicht nach ${NOTES_DIR}/ verschoben werden`, err);
    }
  }

  /** Liest den Ordner ein; beim ersten Mal alles, danach nur, was sich seit dem letzten Stand geändert hat. */
  async function scan(initial: boolean): Promise<ExternalChange | null> {
    const change: ExternalChange = { notes: [], tags: false, snippets: false, terms: false, events: false };
    const seen = new Map<string, string>(); // id → stem
    const names = new Set<string>();
    const legacy: string[] = [];

    for (const entry of await fs.list('')) {
      if (entry.kind !== 'file') continue;
      if (entry.name.endsWith(NOTE_EXT)) legacy.push(entry.name);
      else names.add(entry.name.toLowerCase());
    }
    // Alter Aufbau: Notiz-Dateien neben der .md → nach `.mitschrift/notizen/` umziehen.
    for (const name of legacy) await moveLegacyNote(name);

    const inNotesDir = new Set<string>();
    /** Alle Dateien je Notiz-ID – normalerweise eine, bei Sync-Konflikten („… (conflicted copy)“) mehrere. */
    const candidates = new Map<string, Candidate[]>();
    const addCandidate = (c: Candidate) => candidates.set(c.note.id, [...(candidates.get(c.note.id) ?? []), c]);

    // Dateiname → ID, einmal aufgebaut: ein Suchen pro Datei wäre bei zigtausend Notizen quadratisch.
    const idByStem = new Map<string, string>();
    for (const [id, s] of stems) idByStem.set(s, id);
    const noteEntries: string[] = [];
    for (const entry of await fs.list(NOTES_DIR)) {
      if (entry.kind !== 'file') continue;
      inNotesDir.add(entry.name.toLowerCase());
      if (entry.name.endsWith(NOTE_EXT)) noteEntries.push(entry.name.slice(0, -NOTE_EXT.length));
    }

    /** Liest eine Notiz-Datei (oder übernimmt den bekannten Stand, wenn sie unverändert ist). */
    const readEntry = async (stem: string) => {
      const path = notePath(stem);
      const knownId = idByStem.get(stem);
      /**
       * Datei ist aufgelistet, ließ sich aber nicht lesen (Fehler, Datei gerade ersetzt, iCloud lädt sie noch): den bekannten Stand
       * behalten. Gelöscht gilt eine Notiz nur, wenn die Datei beim nächsten Durchlauf nicht mehr aufgelistet wird.
       */
      const keepKnown = () => {
        if (knownId && notes.has(knownId)) addCandidate({ stem, path, note: notes.get(knownId)!, text: texts.get(path) });
      };
      // Beim ersten Einlesen wird ohnehin gelesen – die Änderungszeit liefert `read` gleich mit.
      let unchanged = false;
      if (!initial) {
        let modified: number | undefined;
        try {
          modified = await fs.modified(path);
        } catch {
          return keepKnown();
        }
        if (modified === undefined) return keepKnown();
        unchanged = stamps.get(path) === modified;
      }
      // Unverändert seit dem letzten Lesen: den bekannten Stand übernehmen, ohne die Datei zu öffnen.
      if (unchanged && knownId && notes.has(knownId)) {
        addCandidate({ stem, path, note: notes.get(knownId)!, text: texts.get(path) });
        return;
      }
      if (unchanged && conflicts.has(stem)) {
        addCandidate({ stem, path, note: conflicts.get(stem)!.theirs, text: texts.get(path) });
        return;
      }
      let file: { blob: Blob; lastModified: number } | undefined;
      try {
        file = await fs.read(path);
      } catch {
        return keepKnown();
      }
      if (!file) return keepKnown();
      let text: string;
      try {
        text = await file.blob.text();
      } catch {
        return keepKnown();
      }
      stamps.set(path, file.lastModified);
      if (!initial && knownId && texts.get(path) === text && notes.has(knownId)) {
        addCandidate({ stem, path, note: notes.get(knownId)!, text });
        return;
      }
      let note: Note | null = null;
      try {
        note = fromNoteFile(JSON.parse(text));
      } catch {
        // Gerade halb geschrieben oder von Hand kaputt editiert – beim nächsten Durchlauf nochmal.
        stamps.delete(path);
        if (knownId && notes.has(knownId)) addCandidate({ stem, path, note: notes.get(knownId)!, text: texts.get(path) });
        return;
      }
      if (!note) return;
      addCandidate({ stem, path, note, text });
    };
    // Mehrere Dateien gleichzeitig: bei einem großen Vault dauert sonst jeder Zugriff einzeln.
    await pool(noteEntries, 24, readEntry);

    const nextConflicts = new Map<string, NoteConflict>();
    for (const [id, list] of candidates) {
      // Hauptdatei: die bisherige, sonst (erstes Einlesen, Umbenennung von außen) die jüngste Fassung.
      const known = stems.get(id);
      const ranked = [...list].sort((x, y) => y.note.updatedAt - x.note.updatedAt || x.stem.length - y.stem.length);
      const primary = (!initial && list.find((c) => c.stem === known)) || ranked[0];
      if (primary.text !== undefined) texts.set(primary.path, primary.text);
      seen.set(id, primary.stem);
      const prev = notes.get(id);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(primary.note) || known !== primary.stem) {
        notes.set(id, primary.note);
        stems.set(id, primary.stem);
        change.notes.push(id);
        if (!initial) scheduleMirror(id);
      }
      // Weitere Dateien mit derselben ID: gleiche Fassung ist nur eine Kopie, abweichende ist ein Konflikt.
      for (const other of list) {
        if (other === primary) continue;
        if (other.text !== undefined) texts.set(other.path, other.text);
        if (JSON.stringify(other.note) === JSON.stringify(primary.note)) continue;
        nextConflicts.set(other.stem, { key: other.stem, noteId: id, theirs: other.note, file: `${other.stem}${NOTE_EXT}` });
      }
    }
    const conflictsChanged =
      nextConflicts.size !== conflicts.size ||
      [...nextConflicts].some(([k, v]) => JSON.stringify(conflicts.get(k)?.theirs) !== JSON.stringify(v.theirs));
    conflicts = nextConflicts;
    if (conflictsChanged && !initial) emitConflictsChanged();

    // Von außen gelöscht: aus dem Bestand nehmen (der Spiegel gehört uns und darf mit).
    for (const id of [...notes.keys()]) {
      if (seen.has(id)) continue;
      const stem = stems.get(id);
      notes.delete(id);
      stems.delete(id);
      change.notes.push(id);
      if (stem && names.has((stem + MIRROR_EXT).toLowerCase())) void remove(stem + MIRROR_EXT).catch(() => undefined);
    }

    scannedNames = names;
    rootNames.clear();
    for (const n of names) rootNames.add(n);
    noteNames.clear();
    for (const n of inNotesDir) noteNames.add(n);
    for (const s of stems.values()) {
      noteNames.add((s + NOTE_EXT).toLowerCase());
      rootNames.add((s + MIRROR_EXT).toLowerCase());
    }

    for (const key of Object.keys(META) as MetaKey[]) {
      if ((await loadMeta(key, initial)) && key !== 'files' && key !== 'trash' && key !== 'imported') change[key] = true;
    }

    const any = change.notes.length || change.tags || change.snippets || change.terms || change.events || change.properties || change.reviews || change.folders;
    return any ? change : null;
  }

  async function rescan() {
    // Während eigener Schreibvorgänge (z. B. Umbenennen) sähe der Ordner kurz inkonsistent aus.
    if (scanning || pendingWrites > 0 || scanHold > 0) return;
    scanning = true;
    try {
      const change = await scan(false);
      if (change) emitExternalChange(change);
    } catch (err) {
      console.warn('Mitschrift: Ordner konnte nicht abgeglichen werden', err);
    } finally {
      scanning = false;
    }
  }

  await scan(true);

  // ---------- Hilfen für Mehrfach-Änderungen ----------
  /** Ändert Tag-Listen überall (Notizen, Glossar, Termine), ohne `updatedAt` anzufassen. */
  async function rewriteTagRefs(fn: (list: string[]) => string[]) {
    const jobs: Promise<unknown>[] = [];
    for (const note of notes.values()) {
      const next = fn(note.tags);
      if (next !== note.tags) {
        const updated = { ...note, tags: next };
        notes.set(note.id, updated);
        jobs.push(persistNote(updated));
      }
    }
    let termsChanged = false;
    terms = terms.map((t) => {
      const next = fn(t.tags);
      if (next === t.tags) return t;
      termsChanged = true;
      return { ...t, tags: next };
    });
    let eventsChanged = false;
    events = events.map((e) => {
      const next = fn(e.tags);
      if (next === e.tags) return e;
      eventsChanged = true;
      return { ...e, tags: next };
    });
    if (termsChanged) jobs.push(saveMeta('terms'));
    if (eventsChanged) jobs.push(saveMeta('events'));
    await Promise.all(jobs);
  }

  async function readStoredFile(entry: FileEntry): Promise<Blob | undefined> {
    const f = (await fs.read(entry.path))?.blob;
    if (!f) return undefined;
    return entry.mimeType && f.type !== entry.mimeType ? new Blob([f], { type: entry.mimeType }) : f;
  }

  async function allocFilePath(name: string) {
    const taken = new Set(files.map((f) => f.path.toLowerCase()));
    for (const e of await fs.list(FILES_DIR).catch(() => [])) taken.add(`${FILES_DIR}/${e.name}`.toLowerCase());
    const clean = stemFor(name);
    const dot = clean.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
    for (let i = 1; ; i++) {
      const path = `${FILES_DIR}/${i === 1 ? base : `${base} ${i}`}${ext}`;
      if (!taken.has(path.toLowerCase())) return path;
    }
  }

  let lastTagCreated = 0;

  const adapter: FolderAdapter = {
    folderName: fs.name,
    importedPaths,

    async markImported(paths, save) {
      for (const path of paths) {
        importedPaths.add(path);
        importedIds.add(pathId('note', path));
      }
      if (save) await saveMeta('imported');
    },

    mirrorNames() {
      return new Set([...stems.values()].map((stem) => (stem + MIRROR_EXT).toLowerCase()));
    },

    fileIds() {
      return files.map((f) => f.id);
    },

    holdScan(on) {
      scanHold = Math.max(0, scanHold + (on ? 1 : -1));
    },

    watch() {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const soon = () => {
        clearTimeout(burst);
        burst = setTimeout(() => void rescan(), 300);
      };
      let burst: ReturnType<typeof setTimeout> | undefined;

      // Benachrichtigung bei Änderungen, wo möglich. Polling bleibt als (seltener) Fallback.
      const unwatch = fs.watch(soon);
      const interval = unwatch ? 30_000 : 3_000;
      const tick = () => {
        if (stopped) return;
        if (document.visibilityState === 'visible') void rescan();
        timer = setTimeout(tick, interval);
      };
      timer = setTimeout(tick, interval);
      const onVisible = () => document.visibilityState === 'visible' && soon();
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('focus', soon);
      return () => {
        stopped = true;
        clearTimeout(timer);
        clearTimeout(burst);
        unwatch?.();
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('focus', soon);
      };
    },

    async listNotes() {
      return [...notes.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async getNote(id) {
      return notes.get(id);
    },

    async createNote(init = {}) {
      const now = Date.now();
      const note: Note = {
        id: crypto.randomUUID(),
        title: '',
        content: '',
        folder: null,
        parentId: null,
        tags: [],
        starred: false,
        createdAt: now,
        updatedAt: now,
        ...init,
      };
      notes.set(note.id, note);
      await persistNote(note);
      return note;
    },

    async putSynced(id, patch) {
      const prev = notes.get(id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch, id };
      notes.set(id, next);
      await persistNote(next);
      return next;
    },

    readSyncLink: () => readSyncLinkFile(fs),
    writeSyncLink: (link) => writeSyncLinkFile(fs, link),
    readKeptSpace: () => readKeptSpaceFile(fs),
    writeKeptSpace: (id) => writeKeptSpaceFile(fs, id),
    async readSharesFile() {
      try {
        const f = await fs.read(SHARES_PATH);
        return f ? await f.blob.text() : null;
      } catch {
        return null;
      }
    },
    async writeSharesFile(text) {
      if (text === null) await fs.remove(SHARES_PATH).catch(() => undefined);
      else await fs.write(SHARES_PATH, text);
    },

    async updateNote(id, patch: NotePatch) {
      const prev = notes.get(id);
      if (!prev) return undefined;
      // Reines Verschieben im Baum zählt nicht als Bearbeitung – die Liste soll nicht umsortieren.
      const onlyMove = Object.keys(patch).every((k) => k === 'parentId' || k === 'folder');
      const next = { ...prev, ...patch, updatedAt: onlyMove ? prev.updatedAt : Date.now() };
      notes.set(id, next);
      await persistNote(next);
      return next;
    },

    async deleteNote(id) {
      const note = notes.get(id);
      const jobs: Promise<unknown>[] = [];
      if (note) {
        // Erst sicher im Papierkorb ablegen, dann die Datei entfernen – scheitert das Schreiben, bleibt die Notiz.
        trash = [...trash.filter((t) => t.id !== id), { ...note, trashedAt: Date.now() }];
        try {
          await saveMeta('trash');
        } catch (err) {
          trash = trash.filter((t) => t.id !== id);
          throw err;
        }
        jobs.push(dropNote(id) ?? Promise.resolve());
      }
      // Unterseiten nicht mitlöschen, sondern an die Eltern-Notiz hängen (ohne updatedAt zu ändern).
      for (const child of notes.values()) {
        if (child.parentId === id) {
          const moved = { ...child, ...liftedPlace(note) };
          notes.set(child.id, moved);
          jobs.push(persistNote(moved));
        }
      }
      await Promise.all(jobs);
    },

    async listTrash() {
      return [...trash].sort((a, b) => b.trashedAt - a.trashedAt);
    },

    async restoreNote(id) {
      const trashed = trash.find((t) => t.id === id);
      if (!trashed) return undefined;
      const { trashedAt: _, ...rest } = trashed;
      const note: Note = { ...rest, parentId: rest.parentId && notes.has(rest.parentId) ? rest.parentId : null };
      notes.set(id, note);
      // Erst die Datei schreiben, dann aus dem Papierkorb nehmen.
      await persistNote(note);
      trash = trash.filter((t) => t.id !== id);
      await saveMeta('trash');
      return note;
    },

    async purgeNote(id) {
      trash = trash.filter((t) => t.id !== id);
      await saveMeta('trash');
    },

    async listProperties() {
      return [...properties];
    },

    async saveProperties(list) {
      properties = [...list];
      await saveMeta('properties');
    },

    async listFolders() {
      return [...folders];
    },

    async saveFolders(list) {
      folders = [...list];
      await saveMeta('folders');
    },

    async listReviews() {
      return [...reviews];
    },

    async saveReviews(upserts, removeIds = []) {
      const gone = new Set(removeIds);
      const byId = new Map(reviews.filter((r) => !gone.has(r.id)).map((r) => [r.id, r]));
      for (const r of upserts) byId.set(r.id, r);
      reviews = [...byId.values()];
      await saveMeta('reviews');
    },

    async listConflicts() {
      return [...conflicts.values()];
    },

    async resolveConflict(key, choice) {
      const c = conflicts.get(key);
      if (!c) return;
      const changed: string[] = [];
      if (choice === 'theirs') {
        notes.set(c.noteId, c.theirs);
        changed.push(c.noteId);
        await persistNote(c.theirs);
      } else if (choice === 'both') {
        const copy: Note = { ...c.theirs, id: crypto.randomUUID(), title: `${c.theirs.title.trim() || 'Ohne Titel'} (Konflikt)` };
        notes.set(copy.id, copy);
        changed.push(copy.id);
        await persistNote(copy);
      }
      conflicts.delete(key);
      await remove(notePath(key));
      emitConflictsChanged();
      if (changed.length) emitExternalChange({ notes: changed, tags: false, snippets: false, terms: false, events: false });
    },

    async listVersions(noteId) {
      return [...(await loadVersions(noteId))];
    },

    async addVersion(version, keep) {
      const list = await loadVersions(version.noteId);
      const next = [{ ...version, id: crypto.randomUUID() }, ...list].sort((a, b) => b.at - a.at).slice(0, keep);
      versions.set(version.noteId, next);
      await write(versionsPath(version.noteId), json(next));
    },

    async deleteVersions(noteId) {
      versions.delete(noteId);
      await remove(versionsPath(noteId));
    },

    async listTags() {
      return [...tags].sort((a, b) => a.createdAt - b.createdAt);
    },

    async createTag(name, color) {
      lastTagCreated = Math.max(Date.now(), lastTagCreated + 1);
      const tag: Tag = { id: crypto.randomUUID(), name, color, createdAt: lastTagCreated };
      tags = [...tags, tag];
      await saveMeta('tags');
      return tag;
    },

    async updateTag(id, patch) {
      const prev = tags.find((t) => t.id === id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch };
      tags = tags.map((t) => (t.id === id ? next : t));
      await saveMeta('tags');
      if (patch.name !== undefined && patch.name !== prev.name) remirrorAll();
      return next;
    },

    async putTags(list) {
      const ids = new Set(list.map((t) => t.id));
      tags = [...tags.filter((t) => !ids.has(t.id)), ...list];
      await saveMeta('tags');
      remirrorAll();
    },

    async deleteTag(id) {
      tags = tags.filter((t) => t.id !== id);
      await Promise.all([saveMeta('tags'), rewriteTagRefs((list) => (list.includes(id) ? list.filter((t) => t !== id) : list))]);
    },

    async mergeTag(sourceId, targetId) {
      if (sourceId === targetId || !tags.some((t) => t.id === targetId)) return;
      await rewriteTagRefs((list) =>
        list.includes(sourceId) ? list.map((t) => (t === sourceId ? targetId : t)).filter((t, i, a) => a.indexOf(t) === i) : list,
      );
      tags = tags.filter((t) => t.id !== sourceId);
      await saveMeta('tags');
      remirrorAll();
    },

    async listSnippets() {
      return [...snippets].sort((a, b) => b.createdAt - a.createdAt);
    },

    async createSnippet(name, content) {
      const snippet: Snippet = { id: crypto.randomUUID(), name, content, createdAt: Date.now() };
      snippets = [...snippets, snippet];
      await saveMeta('snippets');
      return snippet;
    },

    async deleteSnippet(id) {
      snippets = snippets.filter((s) => s.id !== id);
      await saveMeta('snippets');
    },

    async listTerms() {
      return [...terms].sort((a, b) => a.term.localeCompare(b.term, 'de', { sensitivity: 'base' }));
    },

    async createTerm(init) {
      const now = Date.now();
      const term: Term = { id: crypto.randomUUID(), expansion: '', definition: '', tags: [], createdAt: now, updatedAt: now, ...init };
      terms = [...terms, term];
      await saveMeta('terms');
      return term;
    },

    async updateTerm(id, patch) {
      const prev = terms.find((t) => t.id === id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch, updatedAt: Date.now() };
      terms = terms.map((t) => (t.id === id ? next : t));
      await saveMeta('terms');
      return next;
    },

    async deleteTerm(id) {
      terms = terms.filter((t) => t.id !== id);
      await saveMeta('terms');
    },

    async listEvents() {
      return [...events].sort((a, b) => a.date.localeCompare(b.date));
    },

    async createEvent(init) {
      const now = Date.now();
      const event: CalendarEvent = {
        id: crypto.randomUUID(),
        title: '',
        time: '',
        endTime: '',
        notes: '',
        noteId: null,
        tags: [],
        source: 'manual',
        completed: false,
        createdAt: now,
        updatedAt: now,
        ...init,
      };
      events = [...events, event];
      await saveMeta('events');
      return event;
    },

    async updateEvent(id, patch) {
      const prev = events.find((e) => e.id === id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch, updatedAt: Date.now() };
      events = events.map((e) => (e.id === id ? next : e));
      await saveMeta('events');
      return next;
    },

    async deleteEvent(id) {
      events = events.filter((e) => e.id !== id);
      await saveMeta('events');
    },

    async replaceSyncedEvents(source, fresh) {
      events = [...events.filter((e) => e.source !== source), ...fresh];
      await saveMeta('events');
    },

    async putFile(blob, meta) {
      const id = crypto.randomUUID();
      const mimeType = meta?.mimeType ?? (blob.type || undefined);
      const fallback = `${mimeType?.startsWith('image/') ? 'Bild' : 'Datei'} ${id.slice(0, 8)}.${extFromMime[mimeType ?? ''] ?? 'bin'}`;
      const path = await allocFilePath(meta?.name || fallback);
      const entry: FileEntry = { id, path, name: meta?.name, mimeType, size: blob.size };
      files = [...files, entry];
      await Promise.all([write(path, blob), saveMeta('files')]);
      return id;
    },

    async getFile(id) {
      const entry = files.find((f) => f.id === id);
      return entry ? readStoredFile(entry) : undefined;
    },

    async listFiles() {
      return files.map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size }));
    },

    async deleteFile(id) {
      const entry = files.find((f) => f.id === id);
      if (!entry) return;
      files = files.filter((f) => f.id !== id);
      await Promise.all([remove(entry.path), saveMeta('files')]);
    },

    async getFileMeta(id) {
      const entry = files.find((f) => f.id === id);
      if (!entry) return undefined;
      return { id, name: entry.name, mimeType: entry.mimeType, size: entry.size };
    },

    async dumpAll() {
      const stored: StoredFile[] = [];
      for (const entry of files) {
        const blob = await readStoredFile(entry);
        if (blob) stored.push({ id: entry.id, blob, name: entry.name, mimeType: entry.mimeType, size: entry.size });
      }
      return {
        notes: [...notes.values()],
        tags: [...tags],
        snippets: [...snippets],
        terms: [...terms],
        events: [...events],
        properties: [...properties],
        reviews: [...reviews],
        folders: [...folders],
        files: stored,
      };
    },

    async mergeAll(dump: StorageDump) {
      const result = { added: 0, updated: 0, skipped: 0 };
      const jobs: Promise<unknown>[] = [];
      for (const note of dump.notes) {
        const prev = notes.get(note.id);
        if (!prev) result.added++;
        else if (note.updatedAt > prev.updatedAt) result.updated++;
        else {
          result.skipped++;
          continue;
        }
        notes.set(note.id, note);
        jobs.push(persistNote(note));
      }
      // Tags, Snippets und Dateien ändern sich unter derselben ID nicht inhaltlich – nur Fehlendes ergänzen.
      const missing = <T extends { id: string }>(have: T[], incoming: T[] | undefined) => (incoming ?? []).filter((x) => !have.some((h) => h.id === x.id));
      const newTags = missing(tags, dump.tags);
      if (newTags.length) {
        tags = [...tags, ...newTags];
        jobs.push(saveMeta('tags'));
      }
      const newProps = missing(properties, dump.properties);
      if (newProps.length) {
        properties = [...properties, ...newProps];
        jobs.push(saveMeta('properties'));
      }
      const newFolders = (dump.folders ?? []).filter((f) => !folders.some((h) => h.path === f.path));
      if (newFolders.length) {
        folders = [...folders, ...newFolders];
        jobs.push(saveMeta('folders'));
      }
      if (dump.reviews?.length) {
        const byId = new Map(reviews.map((r) => [r.id, r]));
        let changed = false;
        for (const r of dump.reviews) {
          const prev = byId.get(r.id);
          if (!prev || prev.last < r.last) {
            byId.set(r.id, r);
            changed = true;
          }
        }
        if (changed) {
          reviews = [...byId.values()];
          jobs.push(saveMeta('reviews'));
        }
      }
      const newSnippets = missing(snippets, dump.snippets);
      if (newSnippets.length) {
        snippets = [...snippets, ...newSnippets];
        jobs.push(saveMeta('snippets'));
      }
      // Glossar und Termine: bei gleicher ID gewinnt die jüngere Fassung.
      const newer = <T extends { id: string; updatedAt: number }>(have: T[], incoming: T[] | undefined) => {
        let changed = false;
        const byId = new Map(have.map((x) => [x.id, x]));
        for (const x of incoming ?? []) {
          const prev = byId.get(x.id);
          if (!prev || x.updatedAt > prev.updatedAt) {
            byId.set(x.id, x);
            changed = true;
          }
        }
        return changed ? [...byId.values()] : null;
      };
      const mergedTerms = newer(terms, dump.terms);
      if (mergedTerms) {
        terms = mergedTerms;
        jobs.push(saveMeta('terms'));
      }
      const mergedEvents = newer(events, dump.events);
      if (mergedEvents) {
        events = mergedEvents;
        jobs.push(saveMeta('events'));
      }
      const newFiles = dump.files.filter((f) => !files.some((h) => h.id === f.id));
      for (const f of newFiles) {
        const name = f.name || `${f.blob.type.startsWith('image/') ? 'Bild' : 'Datei'} ${f.id.slice(0, 8)}.${extFromMime[f.mimeType ?? f.blob.type] ?? 'bin'}`;
        const path = await allocFilePath(name);
        files = [...files, { id: f.id, path, name: f.name, mimeType: f.mimeType ?? (f.blob.type || undefined), size: f.size ?? f.blob.size }];
        jobs.push(write(path, f.blob));
      }
      if (newFiles.length) {
        jobs.push(saveMeta('files'));
        // Spiegel nach dem Import neu schreiben, damit Bild-Links auf die nun vorhandenen Anhänge zeigen.
        remirrorAll();
      }
      await Promise.all(jobs);
      return result;
    },
  };

  // Spiegel, die fehlen (z. B. nach einem Import von außen), beim Öffnen nachziehen.
  let i = 0;
  for (const [id, stem] of stems) if (!scannedNames.has((stem + MIRROR_EXT).toLowerCase())) scheduleMirror(id, 3000 + i++ * 20);

  return adapter;
}

/** Hat der Ordner schon Mitschrift-Daten? */
export async function folderHasVault(fs: VaultFs) {
  for (const entry of await fs.list('')) {
    if (entry.name === META_DIR || (entry.kind === 'file' && entry.name.endsWith(NOTE_EXT))) return true;
  }
  return false;
}

/** Sind im Ordner keine Dateien außer Betriebssystem-Krümeln (`.DS_Store` …)? Nur dort lässt sich ein Cloud-Vault anlegen. */
export async function folderIsEmpty(fs: VaultFs) {
  const junk = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized']);
  return (await fs.list('')).every((e) => junk.has(e.name.toLowerCase()));
}

interface SyncFile {
  spaceId?: string;
  /** Zuletzt mit „Cloud-Kopie behalten“ getrennter Bereich. */
  keptSpaceId?: string;
}

/** `.mitschrift/sync.json` lesen. Fehlt die Datei, ist das „keine Verknüpfung“; ein Lesefehler oder kaputter Inhalt wirft (nie als „aus“ deuten). */
async function readSyncFile(fs: VaultFs): Promise<SyncFile> {
  const f = await fs.read(SYNC_LINK_PATH);
  if (!f) return {};
  const data = JSON.parse(await f.blob.text()) as SyncFile | null;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return { spaceId: str(data?.spaceId), keptSpaceId: str(data?.keptSpaceId) };
}

async function writeSyncFile(fs: VaultFs, data: SyncFile) {
  const out: SyncFile = { ...(data.spaceId ? { spaceId: data.spaceId } : {}), ...(data.keptSpaceId ? { keptSpaceId: data.keptSpaceId } : {}) };
  if (Object.keys(out).length) await fs.write(SYNC_LINK_PATH, `${JSON.stringify(out, null, 2)}\n`);
  else await fs.remove(SYNC_LINK_PATH);
}

/** Beim Schreiben ein kaputtes Altstück überschreiben statt daran zu scheitern (Lesen wirft vorher schon). */
const readForWrite = (fs: VaultFs) => readSyncFile(fs).catch((): SyncFile => ({}));

/** Sync-Verknüpfung eines Ordners lesen, ohne ihn als Vault zu öffnen (z. B. für Vaults, die gerade nicht offen sind). Wirft bei Lesefehlern. */
export async function readSyncLinkFile(fs: VaultFs): Promise<{ spaceId: string } | null> {
  const { spaceId } = await readSyncFile(fs);
  return spaceId ? { spaceId } : null;
}

export async function writeSyncLinkFile(fs: VaultFs, link: { spaceId: string } | null): Promise<void> {
  const cur = await readForWrite(fs);
  await writeSyncFile(fs, { ...cur, spaceId: link?.spaceId });
}

export async function readKeptSpaceFile(fs: VaultFs): Promise<string | null> {
  return (await readSyncFile(fs)).keptSpaceId ?? null;
}

export async function writeKeptSpaceFile(fs: VaultFs, spaceId: string | null): Promise<void> {
  const cur = await readForWrite(fs);
  await writeSyncFile(fs, { ...cur, keptSpaceId: spaceId ?? undefined });
}

/**
 * Ordner, in den ein Cloud-Vault geladen werden darf: leer – oder er enthält nur die Verknüpfung (`.mitschrift/sync.json`) mit demselben
 * Bereich (ein früherer Versuch ist abgebrochen; Wiederholen soll nicht an „nicht leer“ scheitern).
 */
export async function folderIsEmptyOrLinkedTo(fs: VaultFs, spaceId: string): Promise<boolean> {
  if (await folderIsEmpty(fs)) return true;
  const junk = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized']);
  for (const e of await fs.list('')) {
    if (junk.has(e.name.toLowerCase())) continue;
    if (e.kind !== 'directory' || e.name !== META_DIR) return false;
  }
  const inside = (await fs.list(META_DIR)).filter((e) => !junk.has(e.name.toLowerCase()));
  if (inside.length !== 1 || inside[0].kind !== 'file' || `${META_DIR}/${inside[0].name}` !== SYNC_LINK_PATH) return false;
  try {
    return (await readSyncFile(fs)).spaceId === spaceId;
  } catch {
    return false;
  }
}
