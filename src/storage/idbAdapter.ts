import { openDB, type DBSchema } from 'idb';
import { activeDbName } from './appVaults';
import { liftedPlace } from './place';
import type { CalendarEvent, CardReview, FolderDef, Note, NoteVersion, PropertyDef, NotePatch, Snippet, StorageAdapter, StorageDump, StoredFile, Tag, Term, TrashedNote } from './types';

interface MitschriftDB extends DBSchema {
  notes: { key: string; value: Note; indexes: { updatedAt: number } };
  snippets: { key: string; value: Snippet };
  // name/mimeType/size kamen später dazu (siehe StoredFile) – ältere Einträge (z. B. Bilder) haben sie nicht.
  files: { key: string; value: StoredFile };
  tags: { key: string; value: Tag };
  terms: { key: string; value: Term };
  events: { key: string; value: CalendarEvent; indexes: { date: string } };
  trash: { key: string; value: TrashedNote };
  versions: { key: string; value: NoteVersion; indexes: { noteId: string } };
  /** Einzelwerte ohne eigene Tabelle (z. B. `properties`). */
  meta: { key: string; value: unknown };
}

/** Name der IndexedDB des Standard-Vaults „App-Speicher“ – unverändert, damit bestehende Notizen ohne Umzug dort bleiben. */
export const DEFAULT_DB_NAME = 'mitschrift';

/**
 * Local-first-Speicher im Browser. Jeder App-Speicher-Vault hat seine eigene Datenbank (`dbName`);
 * die Datenbank des Standard-Vaults heißt `mitschrift` (siehe `appVaults.ts`).
 */
export function createIdbAdapter(dbName: string): StorageAdapter {
  const dbPromise = openDB<MitschriftDB>(dbName, 7, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const notes = db.createObjectStore('notes', { keyPath: 'id' });
        notes.createIndex('updatedAt', 'updatedAt');
        db.createObjectStore('snippets', { keyPath: 'id' });
        db.createObjectStore('files', { keyPath: 'id' });
      }
      if (oldVersion < 2) db.createObjectStore('tags', { keyPath: 'id' });
      if (oldVersion < 3) db.createObjectStore('terms', { keyPath: 'id' });
      if (oldVersion < 4) {
        const events = db.createObjectStore('events', { keyPath: 'id' });
        events.createIndex('date', 'date');
      }
      if (oldVersion < 5) db.createObjectStore('trash', { keyPath: 'id' });
      if (oldVersion < 6) db.createObjectStore('versions', { keyPath: 'id' }).createIndex('noteId', 'noteId');
      if (oldVersion < 7) db.createObjectStore('meta');
    },
    // Ein anderer Tab hält noch diese (alte) Verbindung offen und würde damit das Upgrade dort
    // für immer blockieren – hier einfach schließen, der andere Tab lädt sich bei Bedarf neu.
    blocking(_current, _blocked, event) {
      (event.target as IDBDatabase).close();
    },
    // Diese Verbindung wollte upgraden, wurde aber von einem älteren, noch offenen Tab blockiert.
    // Ohne diesen Handler bliebe die dbPromise für immer hängen – und mit ihr jedes storage.*
    // (Notizen laden nie, „Neue Notiz“ tut nichts). Der andere Tab schließt sich via `blocking`
    // oben von selbst; hier reicht ein Reload, sobald das passiert ist.
    blocked() {
      location.reload();
    },
  });

  let lastTagCreated = 0;

  /**
   * Nur für den Sync: Änderungen eines anderen Geräts übernehmen, mit dessen Zeitstempel. `updateNote` setzt immer
   * „jetzt“ – dann sähe jede abgeglichene Notiz frisch bearbeitet aus und die Liste sortierte sich um.
   */
  async function putSynced(id: string, patch: Partial<Note>): Promise<Note | undefined> {
    const db = await dbPromise;
    const tx = db.transaction('notes', 'readwrite');
    const prev = await tx.store.get(id);
    if (!prev) return undefined;
    const next = { ...prev, ...patch, id };
    await tx.store.put(next);
    await tx.done;
    return next;
  }

  /** Local-first-Speicher im Browser. */
  const adapter: StorageAdapter = {
    putSynced,

    async listNotes() {
      const all = await (await dbPromise).getAllFromIndex('notes', 'updatedAt');
      return all.reverse();
    },

    async getNote(id) {
      return (await dbPromise).get('notes', id);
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
      await (await dbPromise).put('notes', note);
      return note;
    },

    async updateNote(id, patch: NotePatch) {
      const db = await dbPromise;
      const tx = db.transaction('notes', 'readwrite');
      const prev = await tx.store.get(id);
      if (!prev) return undefined;
      // Reines Verschieben im Baum zählt nicht als Bearbeitung – die Liste soll nicht umsortieren.
      const onlyMove = Object.keys(patch).every((k) => k === 'parentId' || k === 'folder');
      const next = { ...prev, ...patch, updatedAt: onlyMove ? prev.updatedAt : Date.now() };
      await tx.store.put(next);
      await tx.done;
      return next;
    },

    async deleteNote(id) {
      const db = await dbPromise;
      const tx = db.transaction(['notes', 'trash'], 'readwrite');
      const notes = tx.objectStore('notes');
      const note = await notes.get(id);
      if (note) await tx.objectStore('trash').put({ ...note, trashedAt: Date.now() });
      await notes.delete(id);
      // Unterseiten nicht mitlöschen, sondern an die Eltern-Notiz hängen (ohne updatedAt zu ändern).
      for (const child of await notes.getAll()) {
        if (child.parentId === id) await notes.put({ ...child, ...liftedPlace(note) });
      }
      await tx.done;
    },

    async listTrash() {
      const all = await (await dbPromise).getAll('trash');
      return all.sort((a, b) => b.trashedAt - a.trashedAt);
    },

    async restoreNote(id) {
      const db = await dbPromise;
      const tx = db.transaction(['notes', 'trash'], 'readwrite');
      const trashed = await tx.objectStore('trash').get(id);
      if (!trashed) return undefined;
      const { trashedAt: _, ...rest } = trashed;
      const parentOk = rest.parentId ? !!(await tx.objectStore('notes').get(rest.parentId)) : true;
      const note: Note = { ...rest, parentId: parentOk ? (rest.parentId ?? null) : null };
      await tx.objectStore('notes').put(note);
      await tx.objectStore('trash').delete(id);
      await tx.done;
      return note;
    },

    async purgeNote(id) {
      await (await dbPromise).delete('trash', id);
    },

    async listProperties() {
      return ((await (await dbPromise).get('meta', 'properties')) as PropertyDef[] | undefined) ?? [];
    },

    async saveProperties(list) {
      await (await dbPromise).put('meta', list, 'properties');
    },

    async listFolders() {
      return ((await (await dbPromise).get('meta', 'folders')) as FolderDef[] | undefined) ?? [];
    },

    async saveFolders(list) {
      await (await dbPromise).put('meta', list, 'folders');
    },

    async listReviews() {
      return ((await (await dbPromise).get('meta', 'reviews')) as CardReview[] | undefined) ?? [];
    },

    async saveReviews(upserts, removeIds = []) {
      const db = await dbPromise;
      const tx = db.transaction('meta', 'readwrite');
      const have = ((await tx.store.get('reviews')) as CardReview[] | undefined) ?? [];
      const gone = new Set(removeIds);
      const byId = new Map(have.filter((r) => !gone.has(r.id)).map((r) => [r.id, r]));
      for (const r of upserts) byId.set(r.id, r);
      await tx.store.put([...byId.values()], 'reviews');
      await tx.done;
    },

    async listConflicts() {
      return [];
    },

    async resolveConflict() {},

    async listVersions(noteId) {
      const all = await (await dbPromise).getAllFromIndex('versions', 'noteId', noteId);
      return all.sort((a, b) => b.at - a.at);
    },

    async addVersion(version, keep) {
      const db = await dbPromise;
      const tx = db.transaction('versions', 'readwrite');
      await tx.store.put({ ...version, id: crypto.randomUUID() });
      const all = (await tx.store.index('noteId').getAll(version.noteId)).sort((a, b) => b.at - a.at);
      for (const old of all.slice(keep)) await tx.store.delete(old.id);
      await tx.done;
    },

    async deleteVersions(noteId) {
      const db = await dbPromise;
      const tx = db.transaction('versions', 'readwrite');
      for (const key of await tx.store.index('noteId').getAllKeys(noteId)) await tx.store.delete(key);
      await tx.done;
    },

    async listTags() {
      const all = await (await dbPromise).getAll('tags');
      return all.sort((a, b) => a.createdAt - b.createdAt);
    },

    async createTag(name, color) {
      // Streng steigend, damit mehrere Tags in derselben Millisekunde ihre Reihenfolge behalten.
      lastTagCreated = Math.max(Date.now(), lastTagCreated + 1);
      const tag: Tag = { id: crypto.randomUUID(), name, color, createdAt: lastTagCreated };
      await (await dbPromise).put('tags', tag);
      return tag;
    },

    async updateTag(id, patch) {
      const db = await dbPromise;
      const prev = await db.get('tags', id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch };
      await db.put('tags', next);
      return next;
    },

    async putTags(list) {
      const tx = (await dbPromise).transaction('tags', 'readwrite');
      for (const tag of list) await tx.store.put(tag);
      await tx.done;
    },

    async deleteTag(id) {
      const db = await dbPromise;
      const tx = db.transaction(['tags', 'notes', 'terms', 'events'], 'readwrite');
      await tx.objectStore('tags').delete(id);
      const terms = tx.objectStore('terms');
      for (const t of await terms.getAll()) {
        if (t.tags.includes(id)) await terms.put({ ...t, tags: t.tags.filter((x) => x !== id) });
      }
      const notes = tx.objectStore('notes');
      // Ohne updatedAt zu ändern – das Entfernen eines Tags soll die Sortierung nicht verschieben.
      for (const note of await notes.getAll()) {
        if (note.tags.includes(id)) await notes.put({ ...note, tags: note.tags.filter((t) => t !== id) });
      }
      const events = tx.objectStore('events');
      for (const e of await events.getAll()) {
        if (e.tags.includes(id)) await events.put({ ...e, tags: e.tags.filter((t) => t !== id) });
      }
      await tx.done;
    },

    async mergeTag(sourceId, targetId) {
      if (sourceId === targetId) return;
      const db = await dbPromise;
      const tx = db.transaction(['tags', 'notes', 'terms', 'events'], 'readwrite');
      const target = await tx.objectStore('tags').get(targetId);
      if (!target) return;
      // Ohne updatedAt zu ändern – das Zusammenführen soll die Sortierung nicht verschieben.
      const swap = (tags: string[]) =>
        tags.includes(sourceId) ? tags.map((t) => (t === sourceId ? targetId : t)).filter((t, i, a) => a.indexOf(t) === i) : tags;
      const notes = tx.objectStore('notes');
      for (const note of await notes.getAll()) {
        if (note.tags.includes(sourceId)) await notes.put({ ...note, tags: swap(note.tags) });
      }
      const terms = tx.objectStore('terms');
      for (const t of await terms.getAll()) {
        if (t.tags.includes(sourceId)) await terms.put({ ...t, tags: swap(t.tags) });
      }
      const events = tx.objectStore('events');
      for (const e of await events.getAll()) {
        if (e.tags.includes(sourceId)) await events.put({ ...e, tags: swap(e.tags) });
      }
      await tx.objectStore('tags').delete(sourceId);
      await tx.done;
    },

    async listSnippets() {
      const all = await (await dbPromise).getAll('snippets');
      return all.sort((a, b) => b.createdAt - a.createdAt);
    },

    async createSnippet(name, content) {
      const snippet: Snippet = { id: crypto.randomUUID(), name, content, createdAt: Date.now() };
      await (await dbPromise).put('snippets', snippet);
      return snippet;
    },

    async deleteSnippet(id) {
      await (await dbPromise).delete('snippets', id);
    },

    async listTerms() {
      const all = await (await dbPromise).getAll('terms');
      return all.sort((a, b) => a.term.localeCompare(b.term, 'de', { sensitivity: 'base' }));
    },

    async createTerm(init) {
      const now = Date.now();
      const term: Term = { id: crypto.randomUUID(), expansion: '', definition: '', tags: [], createdAt: now, updatedAt: now, ...init };
      await (await dbPromise).put('terms', term);
      return term;
    },

    async updateTerm(id, patch) {
      const db = await dbPromise;
      const prev = await db.get('terms', id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch, updatedAt: Date.now() };
      await db.put('terms', next);
      return next;
    },

    async deleteTerm(id) {
      await (await dbPromise).delete('terms', id);
    },

    async listEvents() {
      const all = await (await dbPromise).getAllFromIndex('events', 'date');
      return all;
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
      await (await dbPromise).put('events', event);
      return event;
    },

    async updateEvent(id, patch) {
      const db = await dbPromise;
      const prev = await db.get('events', id);
      if (!prev) return undefined;
      const next = { ...prev, ...patch, updatedAt: Date.now() };
      await db.put('events', next);
      return next;
    },

    async deleteEvent(id) {
      await (await dbPromise).delete('events', id);
    },

    async replaceSyncedEvents(source, events) {
      const db = await dbPromise;
      const tx = db.transaction('events', 'readwrite');
      const store = tx.store;
      // Alte Termine dieser Quelle raus, damit gestrichene/verschobene Stunden nicht liegen bleiben.
      for (const e of await store.getAll()) {
        if (e.source === source) await store.delete(e.id);
      }
      for (const e of events) await store.put(e);
      await tx.done;
    },

    async putFile(blob, meta) {
      const id = crypto.randomUUID();
      await (await dbPromise).put('files', { id, blob, name: meta?.name, mimeType: meta?.mimeType, size: blob.size });
      return id;
    },

    async getFile(id) {
      return (await (await dbPromise).get('files', id))?.blob;
    },

    async listFiles() {
      const out: Omit<StoredFile, 'blob'>[] = [];
      let cursor = await (await dbPromise).transaction('files').store.openCursor();
      while (cursor) {
        const { blob, ...meta } = cursor.value;
        out.push({ ...meta, size: meta.size ?? blob.size, mimeType: meta.mimeType ?? (blob.type || undefined) });
        cursor = await cursor.continue();
      }
      return out;
    },

    async deleteFile(id) {
      await (await dbPromise).delete('files', id);
    },

    async getFileMeta(id) {
      const file = await (await dbPromise).get('files', id);
      if (!file) return undefined;
      const { blob: _blob, ...meta } = file;
      return meta;
    },
    async dumpAll() {
      const db = await dbPromise;
      const tx = db.transaction(['notes', 'tags', 'snippets', 'files', 'terms', 'events', 'meta']);
      const [notes, tags, snippets, files, terms, events, properties, reviews, folders] = await Promise.all([
        tx.objectStore('notes').getAll(),
        tx.objectStore('tags').getAll(),
        tx.objectStore('snippets').getAll(),
        tx.objectStore('files').getAll(),
        tx.objectStore('terms').getAll(),
        tx.objectStore('events').getAll(),
        tx.objectStore('meta').get('properties') as Promise<PropertyDef[] | undefined>,
        tx.objectStore('meta').get('reviews') as Promise<CardReview[] | undefined>,
        tx.objectStore('meta').get('folders') as Promise<FolderDef[] | undefined>,
      ]);
      await tx.done;
      return { notes, tags, snippets, files, terms, events, properties: properties ?? [], reviews: reviews ?? [], folders: folders ?? [] };
    },

    async mergeAll(dump: StorageDump) {
      const db = await dbPromise;
      const tx = db.transaction(['notes', 'tags', 'snippets', 'files', 'terms', 'events', 'meta'], 'readwrite');
      const result = { added: 0, updated: 0, skipped: 0 };
      const notes = tx.objectStore('notes');
      for (const note of dump.notes) {
        const prev = await notes.get(note.id);
        if (!prev) result.added++;
        else if (note.updatedAt > prev.updatedAt) result.updated++;
        else {
          result.skipped++;
          continue;
        }
        await notes.put(note);
      }
      // Tags, Snippets und Dateien ändern sich unter derselben ID nicht inhaltlich – nur Fehlendes ergänzen.
      const addMissing = async <S extends 'tags' | 'snippets' | 'files'>(name: S, items: MitschriftDB[S]['value'][]) => {
        const store = tx.objectStore(name);
        for (const item of items) if (!(await store.getKey(item.id))) await store.put(item);
      };
      await addMissing('tags', dump.tags);
      await addMissing('snippets', dump.snippets);
      await addMissing('files', dump.files);
      // Eigenschaften: fehlende Definitionen ergänzen.
      if (dump.properties?.length) {
        const have = ((await tx.objectStore('meta').get('properties')) as PropertyDef[] | undefined) ?? [];
        const extra = dump.properties.filter((p) => !have.some((h) => h.id === p.id));
        if (extra.length) await tx.objectStore('meta').put([...have, ...extra], 'properties');
      }
      if (dump.folders?.length) {
        const have = ((await tx.objectStore('meta').get('folders')) as FolderDef[] | undefined) ?? [];
        const extra = dump.folders.filter((f) => !have.some((h) => h.path === f.path));
        if (extra.length) await tx.objectStore('meta').put([...have, ...extra], 'folders');
      }
      // Lernstände: bei gleicher Karte gilt die zuletzt gelernte.
      if (dump.reviews?.length) {
        const have = ((await tx.objectStore('meta').get('reviews')) as CardReview[] | undefined) ?? [];
        const byId = new Map(have.map((r) => [r.id, r]));
        for (const r of dump.reviews) if (!byId.has(r.id) || byId.get(r.id)!.last < r.last) byId.set(r.id, r);
        await tx.objectStore('meta').put([...byId.values()], 'reviews');
      }
      // Glossar und Termine: bei gleicher ID gewinnt die jüngere Fassung.
      const putNewer = async <S extends 'terms' | 'events'>(name: S, items: MitschriftDB[S]['value'][] | undefined) => {
        const store = tx.objectStore(name);
        for (const item of items ?? []) {
          const prev = await store.get(item.id);
          if (!prev || item.updatedAt > prev.updatedAt) await store.put(item);
        }
      };
      await putNewer('terms', dump.terms);
      await putNewer('events', dump.events);
      await tx.done;
      return result;
    },
  };
  return adapter;
}

/** Der beim Start gewählte App-Speicher-Vault (Neuladen wechselt ihn, siehe `appVaults.ts`). */
export const idbAdapter: StorageAdapter = createIdbAdapter(activeDbName());
