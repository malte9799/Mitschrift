import type { Note, StorageAdapter } from './types';

/**
 * Notiz (mit allen Unterseiten) in einen anderen Vault kopieren oder verschieben – Quelle und Ziel sind beliebige Speicher
 * (App-Speicher oder Ordner). Im Ziel entstehen neue Notizen mit neuen IDs; Verweise zwischen den mitgenommenen Notizen
 * und auf Dateien (Bilder, Anhänge) werden auf die neuen IDs umgeschrieben. Tags kommen über den Namen mit (fehlende werden angelegt).
 * Nicht mitgenommen: Eigenschaften (sie hängen an den Definitionen des Quell-Vaults), Verlauf und Lernstände.
 * Verschieben legt die Quell-Notizen erst in den Papierkorb, wenn alles im Ziel angekommen ist (30 Tage wiederherstellbar).
 * Scheitert das Kopieren, wird das schon Angelegte im Ziel wieder entfernt (angelegte Tags und kopierte Dateien bleiben, sie schaden nicht).
 * Erstellungsdatum und Ordner der Notizen kommen mit.
 */
export interface TransferResult {
  /** Anzahl der Notizen im Ziel. */
  notes: number;
  files: number;
  /** ID der obersten Notiz im Ziel. */
  rootId: string;
  /** Alte → neue Notiz-ID. */
  idMap: Map<string, string>;
}

/** Die Notiz und alle Unterseiten, Eltern vor Kindern. Schutz gegen Zyklen. */
export function subtreeOf(all: Note[], rootId: string): Note[] {
  const byParent = new Map<string, Note[]>();
  for (const n of all) if (n.parentId) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n]);
  const root = all.find((n) => n.id === rootId);
  if (!root) return [];
  const out: Note[] = [];
  const seen = new Set<string>();
  const queue = [root];
  while (queue.length) {
    const n = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
    queue.push(...(byParent.get(n.id) ?? []));
  }
  return out;
}

export async function transferNote(src: StorageAdapter, dst: StorageAdapter, rootId: string, mode: 'copy' | 'move'): Promise<TransferResult> {
  const tree = subtreeOf(await src.listNotes(), rootId);
  if (!tree.length) throw new Error('Diese Notiz gibt es nicht mehr.');

  // Dateien, die in den Texten vorkommen (Verweise stehen als ID im Notiz-JSON).
  const all = tree.map((n) => n.content).join('\n');
  const fileMap = new Map<string, string>();
  for (const meta of await src.listFiles()) {
    if (!all.includes(meta.id)) continue;
    const blob = await src.getFile(meta.id);
    if (blob) fileMap.set(meta.id, await dst.putFile(blob, { name: meta.name, mimeType: meta.mimeType }));
  }

  // Tags über den Namen.
  const srcTags = new Map((await src.listTags()).map((t) => [t.id, t]));
  const dstTags = await dst.listTags();
  const tagMap = new Map<string, string>();
  for (const n of tree) {
    for (const id of n.tags) {
      const t = srcTags.get(id);
      if (!t || tagMap.has(id)) continue;
      const have = dstTags.find((d) => d.name.toLowerCase() === t.name.toLowerCase());
      if (have) tagMap.set(id, have.id);
      else {
        const created = await dst.createTag(t.name, t.color);
        dstTags.push(created);
        tagMap.set(id, created.id);
      }
    }
  }

  // Notizen anlegen, Eltern zuerst; die neuen IDs sind erst nach dem Anlegen bekannt, Verweise in den Texten folgen danach.
  // Scheitert etwas, werden die schon angelegten Notizen im Ziel wieder entfernt – es bleibt keine halbe Kopie zurück, die Quelle ist unberührt.
  const idMap = new Map<string, string>();
  try {
    for (const n of tree) {
      const parentId = n.id === rootId ? null : (idMap.get(n.parentId ?? '') ?? null);
      const made = await dst.createNote({
        title: n.title,
        content: n.content,
        parentId,
        folder: n.folder,
        createdAt: n.createdAt,
        tags: n.tags.map((t) => tagMap.get(t)).filter((t): t is string => !!t),
        starred: n.starred,
        template: n.template,
      });
      idMap.set(n.id, made.id);
    }
    const replacements = [...idMap, ...fileMap];
    for (const n of tree) {
      let content = n.content;
      for (const [from, to] of replacements) if (content.includes(from)) content = content.split(from).join(to);
      if (content !== n.content) await dst.updateNote(idMap.get(n.id)!, { content });
    }
  } catch (err) {
    for (const id of [...idMap.values()].reverse()) {
      try {
        await dst.deleteNote(id);
        await dst.purgeNote(id);
      } catch (undoErr) {
        console.warn(`Mitschrift: Notiz ${id} ließ sich nach dem abgebrochenen Transfer im Ziel nicht entfernen`, undoErr);
      }
    }
    throw err;
  }

  if (mode === 'move') for (const n of [...tree].reverse()) await src.deleteNote(n.id);
  return { notes: tree.length, files: fileMap.size, rootId: idMap.get(rootId)!, idMap };
}
