import { onExternalChange } from '@/storage/changes';
import type { Note, StorageAdapter } from '@/storage/types';
import { metaOf, type Applier, type NoteMeta, type SyncEngine } from './engine';

/**
 * Gleicht den lokalen Speicher mit dem Bereich ab – für alles, was am Sync-Hook (`createHooks`) vorbeikommt:
 * Ordner-Vaults ändern sich auch von außen (Datei in einem anderen Editor bearbeitet, Sync-Dienst wie iCloud bringt Dateien, Notiz
 * von Hand angelegt oder gelöscht). Die Entscheidung folgt der Bearbeitungszeit (`updatedAt`): Die jüngere Fassung gewinnt.
 *
 * Nur bei Änderungen von außen (`deep`) wird auch bei gleicher Zeit der Inhalt verglichen – so fallen Dateien auf, die von Hand
 * bearbeitet wurden, ohne die Zeit anzufassen. Beim Start wird das aus Kostengründen nicht für jede Notiz gemacht.
 */
const META_KEYS = ['title', 'parentId', 'folder', 'tags', 'starred', 'template', 'props'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function metaDiff(note: Note, meta: NoteMeta): Partial<NoteMeta> {
  const want = metaOf(note);
  const out: Record<string, unknown> = {};
  for (const k of META_KEYS) if (!same(want[k], meta[k])) out[k] = want[k];
  return out as Partial<NoteMeta>;
}

/** Zuletzt bekannte, synchronisierte Notizen eines Ordner-Vaults (liegt in der Sync-Datenbank): so fällt auf, was bei geschlossener App gelöscht wurde. */
export interface KnownStore {
  load(): Promise<{ at: number; ids: string[] } | undefined>;
  save(v: { at: number; ids: string[] }): Promise<void>;
}

/** Was tun, wenn auffällig viele Notizen auf einmal fehlen (Ordner verschoben, Laufwerk nicht eingehängt …)? */
export type VanishChoice = 'restore' | 'delete';

export interface ReconcileDeps {
  engine: SyncEngine;
  adapter: () => StorageAdapter;
  applier: Applier;
  /** Wartezeit, bevor eine verschwundene Notiz als gelöscht gilt (Standard 1 s): Atomares Speichern und Sync-Dienste legen Dateien kurz weg. */
  recheckMs?: number;
  /** Zuletzt bekannte Notizen merken (nur Ordner-Vaults); ohne das bleibt „beim Schließen gelöscht“ unbemerkt. */
  known?: KnownStore;
  /** Rückfrage bei Massenlöschung. Ohne Rückfrage-Funktion werden die Notizen aus der Cloud wiederhergestellt (nichts geht verloren). */
  confirmVanished?: (info: { count: number; total: number }) => Promise<VanishChoice>;
  /**
   * Notizen, die beim Start lokal fehlen, obwohl sie bekannt waren: Der Applier legt sie nicht still neu an (sonst käme eine bei
   * geschlossener App gelöschte Datei zurück), bis `reconcileAll` entschieden hat.
   */
  holdBack?: Set<string>;
}

export const VANISH_MAX = 20;
export const VANISH_SHARE = 0.2;

/** Ab wann gilt „verschwunden“ als verdächtig: mehr als 20 Notizen, oder (ab 3) mehr als 20 % der Notizen. */
export function suspiciousVanish(count: number, total: number): boolean {
  return count > VANISH_MAX || (count >= 3 && count > total * VANISH_SHARE);
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Inhalt ohne Randnotizen und Schreibweise, zum Vergleichen. */
function normalized(content: string): string {
  try {
    const { sideNotes: _s, ...rest } = JSON.parse(content) as Record<string, unknown>;
    return JSON.stringify(rest);
  } catch {
    return content;
  }
}

const seenConflicts = new WeakMap<object, Set<string>>();

/**
 * Die Datei im Ordner ist älter als der Stand im Bereich, hat aber anderen Inhalt (von außen bearbeitet): Der Bereich gewinnt, die
 * Fassung der Datei bleibt als eigene Notiz „Titel (Konflikt DATUM)“ erhalten, statt still überschrieben zu werden.
 */
async function keepConflictCopy(deps: ReconcileDeps, note: Note, seed: Note[]) {
  const remote = await deps.engine.readContent(note.id);
  if (!remote || !note.content.trim()) return;
  const mine = normalized(note.content);
  if (mine === normalized(remote)) return;
  const done = seenConflicts.get(deps) ?? seenConflicts.set(deps, new Set()).get(deps)!;
  const sig = `${note.id}|${mine}`;
  if (done.has(sig)) return;
  done.add(sig);
  const d = new Date();
  const stamp = `${d.toLocaleDateString('de-DE')} ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  const copy = await deps.adapter().createNote({ title: `${note.title || 'Ohne Titel'} (Konflikt ${stamp})`, content: note.content, folder: note.folder, parentId: note.parentId ?? null, tags: note.tags, starred: false });
  seed.push(copy);
}

/** Eine lokale Notiz mit dem Bereich vergleichen. Liefert die Notiz, wenn sie neu hochgeladen (geseedet) werden muss. */
async function reconcileNote(deps: ReconcileDeps, note: Note, deep: boolean, seed: Note[]): Promise<Note | null> {
  const { engine: e, applier } = deps;
  if (!e.hasNote(note.id)) return note;
  const meta = e.getMeta(note.id)!;
  if (!meta.deleted) await e.addMissingSideNotes(note.id, note.content);
  const remoteTime = meta.updatedAt ?? 0;
  const cmp = note.updatedAt - remoteTime;
  if (meta.deleted) {
    if (cmp > 0) {
      // Nach dem Löschen woanders hier weiter bearbeitet: die Notiz lebt wieder.
      e.setMeta(note.id, { ...metaOf(note), createdAt: meta.createdAt ?? note.createdAt });
      await e.replaceContent(note.id, note.content);
    } else await applier.metaChanged([note.id]); // Löschung eines anderen Geräts nachziehen
    return null;
  }
  if (cmp > 0 || (deep && cmp === 0)) {
    const diff = metaDiff(note, meta);
    if (cmp > 0) diff.updatedAt = note.updatedAt;
    if (Object.keys(diff).length) e.setMeta(note.id, diff);
    // Inhalt: Yjs bekommt nur die Unterschiede, gleicher Inhalt ändert nichts.
    if (cmp > 0 || deep) await e.replaceContent(note.id, note.content);
  } else if (cmp < 0) {
    // Der Bereich ist neuer als die lokale Datei (z. B. veraltete Kopie vom Sync-Dienst, oder die App endete vor dem Schreiben).
    // Bei einer Änderung von außen mit anderem Inhalt vorher eine Kopie der Datei sichern.
    if (deep) await keepConflictCopy(deps, note, seed);
    await applier.metaChanged([note.id]);
    await e.pullContent(note.id);
  }
  return null;
}

/** Synchronisierte Notizen, die gerade lokal da sind. */
async function syncedLocalIds(deps: ReconcileDeps): Promise<string[]> {
  const { engine: e } = deps;
  return (await deps.adapter().listNotes()).filter((n) => e.hasNote(n.id) && !e.getMeta(n.id)?.deleted).map((n) => n.id);
}

async function saveKnown(deps: ReconcileDeps) {
  if (deps.known) await deps.known.save({ at: Date.now(), ids: await syncedLocalIds(deps) });
}

/** Im Bereich als gelöscht markieren (wie „Löschen“ in der App; mit neuer Zeit, damit ältere Bearbeitungen die Notiz nicht zurückholen). */
function markDeleted(deps: ReconcileDeps, ids: string[]) {
  for (const id of ids) {
    const meta = deps.engine.getMeta(id);
    if (meta && !meta.deleted) deps.engine.setMeta(id, { deleted: true, updatedAt: Date.now() });
  }
}

/** Gelöscht melden – oder, wenn auffällig viele auf einmal fehlen, nachfragen (Ordner verschoben, Laufwerk nicht eingehängt …). */
async function applyVanished(deps: ReconcileDeps, gone: string[], total: number): Promise<void> {
  if (!gone.length) return;
  let choice: VanishChoice = 'delete';
  if (suspiciousVanish(gone.length, total)) choice = deps.confirmVanished ? await deps.confirmVanished({ count: gone.length, total }) : 'restore';
  if (choice === 'delete') markDeleted(deps, gone);
  else {
    for (const id of gone) deps.holdBack?.delete(id);
    await deps.applier.metaChanged(gone); // holt die Notizen aus dem Bereich zurück
  }
}

/** Nach kurzer Wartezeit noch einmal nachsehen, welche der Notizen wirklich fehlen. */
async function stillGone(deps: ReconcileDeps, ids: string[]): Promise<string[]> {
  await wait(deps.recheckMs ?? 1000);
  const gone: string[] = [];
  for (const id of ids) if (!(await deps.adapter().getNote(id))) gone.push(id);
  return gone;
}

/** Nach dem Verbinden: alle lokalen Notizen abgleichen, neue hochladen. */
export async function reconcileAll(deps: ReconcileDeps): Promise<void> {
  const seed: Note[] = [];
  const local = await deps.adapter().listNotes();
  for (const note of local) {
    const s = await reconcileNote(deps, note, false, seed);
    if (s) seed.push(s);
  }
  if (seed.length) await deps.engine.seedNotes(seed, false);

  if (!deps.known) return void deps.holdBack?.clear();
  // Was beim letzten Mal da und synchronisiert war, aber jetzt fehlt: bei geschlossener App gelöscht (oder Ordner verschoben).
  const prev = await deps.known.load();
  const have = new Set(local.map((n) => n.id));
  const missing = (prev?.ids ?? []).filter((id) => {
    const m = deps.engine.getMeta(id);
    // Anderswo seit dem letzten Stand bearbeitet: nicht löschen, die Notiz kommt zurück.
    return !have.has(id) && m && !m.deleted && (m.updatedAt ?? 0) <= prev!.at;
  });
  const total = prev?.ids.length ?? 0;
  const restoreOthers = (prev?.ids ?? []).filter((id) => !have.has(id) && !missing.includes(id) && deps.engine.getMeta(id) && !deps.engine.getMeta(id)!.deleted);
  const job = async () => {
    try {
      if (missing.length) await applyVanished(deps, await stillGone(deps, missing), total);
    } finally {
      deps.holdBack?.clear();
    }
    if (restoreOthers.length) await deps.applier.metaChanged(restoreOthers);
    await saveKnown(deps);
  };
  // Die Rückfrage hält den Start nicht auf.
  if (suspiciousVanish(missing.length, total) && deps.confirmVanished) void job().catch((err) => console.error('Mitschrift Sync: fehlende Notizen', err));
  else await job();
}

/** Änderungen von außen an bestimmten Notizen (Ordner-Beobachtung): hochladen, ändern oder als gelöscht melden. */
export async function reconcileIds(deps: ReconcileDeps, ids: string[]): Promise<void> {
  const seed: Note[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const note = await deps.adapter().getNote(id);
    if (!note) {
      // Nur im Bereich bekannte, lebende Notizen zählen; ob die Datei wirklich weg ist, zeigt die zweite Prüfung unten.
      const meta = deps.engine.getMeta(id);
      if (meta && !meta.deleted) missing.push(id);
      continue;
    }
    const s = await reconcileNote(deps, note, true, seed);
    if (s) seed.push(s);
  }
  if (seed.length) await deps.engine.seedNotes(seed, false);
  if (missing.length) {
    // Atomares Speichern (neue Datei, dann umbenennen) und Sync-Dienste lassen Dateien kurz verschwinden: erst nach einer kurzen Pause löschen.
    const gone = await stillGone(deps, missing);
    const back = missing.filter((id) => !gone.includes(id));
    for (const id of back) {
      const note = await deps.adapter().getNote(id);
      const s = note && (await reconcileNote(deps, note, true, seed));
      if (s) seed.push(s);
    }
    if (seed.length) await deps.engine.seedNotes(seed, false);
    await applyVanished(deps, gone, deps.engine.noteIds().filter((id) => !deps.engine.getMeta(id)?.deleted).length);
  }
  await saveKnown(deps).catch(() => undefined);
}

/** Hört auf Änderungen von außen am Speicher. Eigene Änderungen des Sync (`source: 'sync'`) werden nicht zurückgespielt. */
export function watchExternalChanges(deps: ReconcileDeps): () => void {
  let chain: Promise<unknown> = Promise.resolve();
  const off = onExternalChange((change) => {
    if (change.source === 'sync' || !change.notes.length) return;
    const ids = change.notes;
    chain = chain
      .then(() => deps.engine.ready)
      .then(() => reconcileIds(deps, ids))
      .catch((err) => console.error('Mitschrift Sync: Änderung von außen', err));
  });
  return off;
}
