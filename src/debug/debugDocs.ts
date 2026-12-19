/// <reference types="vite/client" />
import type { BlockTypeId } from '@/editor/blockTypes';
import { storage } from '@/storage';
import { notifyFoldersChanged } from '@/hooks/useFolders';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';

/**
 * Test-Ansichten als Standard-Dokumente – nur auf dem Dev-Server.
 *
 * Jede Datei in `src/debug/docs/*.ts` exportiert per `export default` ein {@link DebugDoc}.
 * Neue Dateien werden automatisch eingesammelt (keine zentrale Liste, die man anpassen muss).
 * Beim Start wird jede Notiz einmal angelegt und bekommt das Tag „debug“ und liegt im Ordner „Debug“; „Debug: Übersicht“ verlinkt alle.
 * Je Block gibt es ein Dokument (Varianten eines Blocks zusammen), `blocks` nennt die abgedeckten Block-Typen –
 * `coverage.test.ts` schlägt fehl, wenn ein Block kein Debug-Dokument oder keine Erwähnung im Handbuch hat.
 * `version` erhöhen, um den Inhalt einer bereits angelegten Notiz beim nächsten Laden zu ersetzen.
 */
export interface DebugDoc {
  /** Stabiler Schlüssel, z. B. „code-workspace“. */
  key: string;
  title: string;
  /** Block-Typen, die dieses Dokument zum Testen enthält (leer bei Features, die kein Block sind). */
  blocks?: BlockTypeId[];
  /** Tiptap-JSON (`{ type: 'doc', content: [...] }`); als Funktion, wenn es auf andere Debug-Notizen verweist. */
  doc: object | ((ids: Record<string, string>) => object);
  version?: number;
}

export const DEBUG_TAG = 'debug';
const DEBUG_FOLDER = 'Debug';
const STATE_KEY = 'mitschrift-debug-docs';
/** Gesetzt, sobald ältere Debug-Notizen einmal einsortiert wurden – danach bleibt liegen, was man selbst verschiebt. */
const FOLDER_KEY = 'mitschrift-debug-folder';
const OVERVIEW_KEY = 'uebersicht';
/**
 * Aufgeteilte Sammel-Dokumente: ihre alten Notizen wandern in den Papierkorb. Bewusst eine feste Liste statt
 * „alles ohne Datei“ – sonst räumt ein Branch die Dokumente eines anderen weg.
 */
const RETIRED = ['trennlinien-callouts', 'spalten-kommentare-inhalt', 'visualisierungen', 'sammlung-medien', 'lernbloecke'];

// Nur im Dev-Server einsammeln: Im Produktions-Build ist der Zweig tot und die Dokumente landen in keinem Chunk.
const loaders = import.meta.env.DEV ? import.meta.glob<{ default: DebugDoc }>('./docs/*.ts') : {};

/** Lädt alle Debug-Dokumente (nur Dev), nach Titel sortiert. */
export async function loadDebugDocs(): Promise<DebugDoc[]> {
  const modules = await Promise.all(Object.values(loaders).map((load) => load()));
  return modules.map((m) => m.default).sort((a, b) => a.title.localeCompare(b.title, 'de'));
}

type State = Record<string, { id: string; version: number | string }>;

/** Übersicht über alle Debug-Notizen, getrennt nach Blöcken und übrigen Features. */
function overviewDoc(docs: DebugDoc[], ids: Record<string, string>): object {
  const section = (title: string, list: DebugDoc[]) => [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: title }] },
    ...list.map((d) => ({ type: 'noteBlock', attrs: { id: ids[d.key], title: d.title, view: 'row' } })),
  ];
  return {
    type: 'doc',
    content: [...section('Blöcke', docs.filter((d) => d.blocks?.length)), ...section('Features', docs.filter((d) => !d.blocks?.length))],
  };
}

function readState(): State {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') as State;
  } catch {
    return {};
  }
}

/** Legt den Ordner „Debug“ an, falls er fehlt. */
async function ensureFolder() {
  const list = await storage.listFolders();
  if (list.some((f) => f.path === DEBUG_FOLDER)) return;
  await storage.saveFolders([...list, { path: DEBUG_FOLDER, icon: 'Bug', color: 'red', description: 'Test-Ansichten des Dev-Servers' }]);
  notifyFoldersChanged();
}

/** Sortiert einmalig Debug-Notizen ein, die es schon vor dem Ordner gab. Wer schon in einem Ordner liegt, bleibt dort. */
async function moveOldDocs(state: State) {
  try {
    if (localStorage.getItem(FOLDER_KEY)) return;
  } catch {
    return;
  }
  const tag = (await storage.listTags()).find((t) => t.name === DEBUG_TAG);
  const ids = new Set(Object.values(state).map((s) => s.id));
  const old = (await storage.listNotes()).filter(
    (n) => !n.folder && !n.parentId && (ids.has(n.id) || (!!tag && n.tags.includes(tag.id) && n.title.startsWith('Debug:'))),
  );
  if (old.length) {
    await ensureFolder();
    for (const n of old) await storage.updateNote(n.id, { folder: DEBUG_FOLDER });
    notifyNotesChanged();
  }
  localStorage.setItem(FOLDER_KEY, '1');
}

let pending: Promise<void> | null = null;

/** Legt fehlende/veraltete Debug-Notizen an. Mehrfachaufrufe (StrictMode) teilen sich einen Durchlauf. */
export function seedDebugDocs(): Promise<void> {
  if (!import.meta.env.DEV) return Promise.resolve();
  pending ??= (async () => {
    const state = readState();
    await moveOldDocs(state);
    const docs = await loadDebugDocs();
    const signature = docs.map((d) => `${d.key}:${d.title}`).join('|');
    const todo = docs.filter((d) => state[d.key]?.version !== (d.version ?? 1));
    const retired = RETIRED.filter((key) => state[key] && !docs.some((d) => d.key === key));
    if (!todo.length && !retired.length && state[OVERVIEW_KEY]?.version === signature) return;

    for (const key of retired) {
      if (await storage.getNote(state[key].id)) await storage.deleteNote(state[key].id);
      delete state[key];
    }

    let tag = (await storage.listTags()).find((t) => t.name === DEBUG_TAG);
    if (!tag) {
      tag = await storage.createTag(DEBUG_TAG, 'red');
      notifyTagsChanged();
    }
    const tags = [tag.id];

    // Erst alle fehlenden Notizen anlegen, damit Dokumente aufeinander verweisen können.
    const ensure = async (key: string, title: string) => {
      if (state[key] && (await storage.getNote(state[key].id))) return;
      await ensureFolder();
      state[key] = { id: (await storage.createNote({ title, tags, folder: DEBUG_FOLDER })).id, version: 0 };
    };
    for (const d of todo) await ensure(d.key, d.title);
    await ensure(OVERVIEW_KEY, 'Debug: Übersicht');
    const ids = Object.fromEntries(Object.entries(state).map(([key, v]) => [key, v.id]));

    const write = async (key: string, title: string, doc: object, version: number | string) => {
      await storage.updateNote(state[key].id, { title, content: JSON.stringify(doc) });
      state[key].version = version;
    };
    for (const d of todo) await write(d.key, d.title, typeof d.doc === 'function' ? d.doc(ids) : d.doc, d.version ?? 1);
    await write(OVERVIEW_KEY, 'Debug: Übersicht', overviewDoc(docs, ids), signature);
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      /* Speicher gesperrt – dann beim nächsten Laden erneut */
    }
    notifyNotesChanged();
  })();
  return pending;
}
