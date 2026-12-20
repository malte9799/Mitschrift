import type * as Y from 'yjs';
import { emitExternalChange } from '@/storage/changes';
import type { StorageAdapter, Tag } from '@/storage/types';
import type { Applier, SyncEngine } from './engine';
import type { SyncDb } from './db';

/**
 * Gleicht die Tag-Liste ab (Name und Farbe). Sie liegt im Index-Dokument als Map `tags`: Tag-ID → Tag, `null` = gelöscht,
 * mit `into` = in einem anderen Tag aufgegangen. Ältere App-Versionen kennen die Map nicht und lassen sie in Ruhe.
 *
 * Notizen tragen nur Tag-IDs. Löschen und Zusammenführen schreibt die Notizen im Bereich nicht um (das überschriebe gleichzeitige
 * Änderungen anderer Geräte); stattdessen übersetzt jedes Gerät die IDs beim Übernehmen (`tagResolver`). So landet auch eine Notiz
 * beim richtigen Tag, die ein Gerät offline noch mit dem alten Tag versehen hat.
 *
 * Wer geändert hat, zeigt wie bei den Ordnern (`folders.ts`) der Vergleich mit dem zuletzt abgeglichenen Stand (`base`).
 * Gleichnamige Tags verschiedener Geräte werden eins: das ältere bleibt.
 */
export const TAGS = 'tags';
const BASE = 'tags';

type Look = Omit<Tag, 'id'>;
type Entry = Look & { into?: string };

const same = (a?: Look, b?: Look) => (a && b ? a.name === b.name && a.color === b.color : !a && !b);
const lookOf = ({ name, color, createdAt }: Look): Look => ({ name, color, createdAt });
const nameKey = (t: Look) => t.name.trim().toLowerCase();
const older = (a: [string, Look], b: [string, Look]) => a[1].createdAt - b[1].createdAt || (a[0] < b[0] ? -1 : 1);

/** Neuer Stand eines Tags aus hier (`local`), dort (`remote`) und dem zuletzt gemeinsamen Stand (`base`); `undefined` = gibt es nicht. */
export function mergeTagLook(local?: Look, remote?: Look, base?: Look): Look | undefined {
  if (same(local, remote) || same(remote, base)) return local;
  if (same(local, base)) return remote;
  if (!local || !remote) return local ?? remote; // Änderung wiegt mehr als Löschen
  if (!base) return remote;
  // Beide geändert: je Feld gilt, wer es geändert hat; bei demselben Feld der Bereich.
  return { ...remote, name: remote.name === base.name ? local.name : remote.name, color: remote.color === base.color ? local.color : remote.color };
}

const isEntry = (v: unknown): v is Entry => {
  const e = v as Entry | null;
  return !!e && typeof e === 'object' && typeof e.name === 'string' && typeof e.color === 'string' && typeof e.createdAt === 'number';
};

/** Wohin führt die ID? Folgt `into`; ein Kreis (zwei Geräte haben gleichzeitig andersherum zusammengeführt) endet überall bei der kleinsten ID. */
function follow(id: string, into: (id: string) => string | undefined): { id: string; path: string[] } {
  const path = [id];
  for (let next = into(id); next !== undefined; next = into(next)) {
    const at = path.indexOf(next);
    if (at >= 0) return { id: path.slice(at).sort()[0], path };
    path.push(next);
  }
  return { id: path[path.length - 1], path };
}

/** Übersetzt Tag-IDs einer Notiz: zusammengeführte zeigen auf das neue Tag, gelöschte fallen weg, unbekannte bleiben (kommen evtl. noch). */
export function tagResolver(index: Y.Doc): (tags: string[]) => string[] {
  const map = index.getMap<Entry | null>(TAGS);
  const into = (id: string) => map.get(id)?.into;
  return (tags) => {
    if (!map.size || !tags.length) return tags;
    return [...new Set(tags.map((t) => follow(t, into).id).filter((t) => map.get(t) !== null))];
  };
}

export interface TagSync {
  /** `local`: Änderung in der App, `merged` = [aufgegangenes Tag, Ziel]. `first`: Der Bereich ist geladen, der erste Abgleich darf laufen. */
  run(why: 'local' | 'remote' | 'outside' | 'first', merged?: [string, string]): Promise<void>;
  watch(): () => void;
}

export function createTagSync(o: { engine: () => SyncEngine; adapter: () => StorageAdapter; applier: Applier; db: Pick<SyncDb, 'getMeta' | 'putMeta'> }): TagSync {
  let chain: Promise<void> = Promise.resolve();
  let stopped = false;
  /** In der App zusammengeführt, aber noch nicht abgeglichen (der erste Abgleich steht evtl. noch aus). */
  const pending = new Map<string, string>();

  async function merge(why: Parameters<TagSync['run']>[0]) {
    const e = o.engine();
    await e.ready;
    const stored = await o.db.getMeta<Record<string, Look>>(BASE);
    // Noch nie abgeglichen: erst wissen, was im Bereich steht (`first`).
    if (stopped || (!stored && why !== 'first')) return;
    const base = new Map(Object.entries(stored ?? {}));
    const local = new Map((await o.adapter().listTags()).map((t) => [t.id, lookOf(t)]));
    if (stopped) return;
    const map = e.index.getMap<Entry | null>(TAGS);
    const entries = new Map<string, Entry>();
    for (const [id, v] of map) if (id && isEntry(v)) entries.set(id, v);
    const merged = new Map(pending);

    // Wer ist in wem aufgegangen: aus dem Bereich, dazu hier Zusammengeführtes.
    const into = new Map<string, string>();
    for (const [id, v] of entries) if (v.into) into.set(id, v.into);
    for (const [from, to] of merged) into.set(from, to);
    for (const id of [...into.keys()]) {
      const end = follow(id, (x) => into.get(x)).id;
      into.delete(end); // nur im Kreis noch vorhanden: dieses Tag bleibt bestehen
    }

    // Alles auf einmal weg, ohne dass es in der App gelöscht wurde: Die Datei fehlt oder ist kaputt – nicht überall löschen.
    const lost = why !== 'local' && !local.size && base.size > 0;
    const next = new Map<string, Look>();
    for (const id of new Set([...local.keys(), ...entries.keys()])) {
      if (into.has(id)) continue;
      const entry = entries.get(id);
      const remote = entry && lookOf(entry);
      const look = lost || entry?.into ? remote : mergeTagLook(local.get(id), remote, base.get(id));
      if (look) next.set(id, look);
    }

    // Gleicher Name: eins daraus machen, das ältere bleibt. Hier Verschwundenes mit gleichem Namen wurde ohne laufenden Sync zusammengeführt.
    const byName = new Map<string, string>();
    for (const [id, look] of [...next].sort(older)) {
      const keep = byName.get(nameKey(look));
      if (keep === undefined) byName.set(nameKey(look), id);
      else {
        into.set(id, keep);
        next.delete(id);
      }
    }
    for (const [id, look] of base) {
      const keep = byName.get(nameKey(look));
      if (keep !== undefined && !local.has(id) && !next.has(id) && !into.has(id) && entries.has(id)) into.set(id, keep);
    }

    e.index.transact(() => {
      for (const [id, look] of next) {
        const entry = entries.get(id);
        if (!entry || entry.into || !same(look, entry)) map.set(id, look);
      }
      for (const [id, to] of into) {
        const look = entries.get(id) ?? local.get(id) ?? base.get(id);
        if (look && entries.get(id)?.into !== to) map.set(id, { ...lookOf(look), into: to });
      }
      for (const id of entries.keys()) if (!next.has(id) && !into.has(id)) map.set(id, null);
    }, 'local');

    // Hier übernehmen: erst neue und geänderte Tags, dann die Verweise (Notizen, Glossar, Termine) der weggefallenen.
    const put = [...next].filter(([id, look]) => !same(look, local.get(id))).map(([id, look]) => ({ id, ...look }));
    if (put.length) await o.adapter().putTags(put);
    const gone = [...local.keys()].filter((id) => !next.has(id));
    for (const id of gone) {
      const to = follow(id, (x) => into.get(x)).id;
      if (to !== id && next.has(to)) await o.adapter().mergeTag(id, to);
      else await o.adapter().deleteTag(id);
    }

    // Notizen, die (laut Bereich) ein betroffenes Tag tragen, neu übersetzen.
    const touched = new Set([...next.keys(), ...base.keys(), ...gone, ...merged.keys()].filter((id) => next.has(id) !== base.has(id)));
    const resolve = tagResolver(e.index);
    const notes = e.noteIds().filter((id) => {
      const meta = e.getMeta(id);
      if (!meta || meta.deleted || !meta.tags?.length) return false;
      if (why === 'first' && resolve(meta.tags).join() !== meta.tags.join()) return true;
      return touched.size > 0 && meta.tags.some((t) => follow(t, (x) => map.get(x)?.into).path.some((x) => touched.has(x)));
    });
    // `initial`: hier neuere Notizen nicht anfassen, sie gehen beim Abgleich hoch.
    if (notes.length) await o.applier.metaChanged(notes, { initial: true });
    if (put.length || gone.length) emitExternalChange({ notes: [], tags: true, snippets: false, terms: gone.length > 0, events: gone.length > 0, source: 'sync' });
    await o.db.putMeta(BASE, Object.fromEntries(next));
    for (const [from, to] of merged) if (pending.get(from) === to) pending.delete(from);
  }

  const run: TagSync['run'] = (why, merged) => {
    if (merged) pending.set(merged[0], merged[1]);
    chain = chain.then(() => merge(why)).catch((err) => console.error('Mitschrift Sync: Tags', err));
    return chain;
  };

  return {
    run,
    watch() {
      stopped = false;
      const map = o.engine().index.getMap(TAGS);
      const onMap = (_e: unknown, txn: { local: boolean }) => void (txn.local || run('remote'));
      map.observe(onMap);
      return () => {
        stopped = true;
        map.unobserve(onMap);
      };
    },
  };
}
