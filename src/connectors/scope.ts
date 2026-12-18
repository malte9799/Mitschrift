/**
 * Was KI-Agenten über MCP sehen dürfen. Reine Funktionen ohne Speicherzugriff – `mcp.ts` schickt jede Anfrage hier durch.
 *
 * Regeln: Eine freigegebene Notiz gibt ihre Unterseiten mit frei. Eine leere Auswahl gibt nichts frei, nie alles.
 * Die Auswahl gilt je Vault (Notiz-IDs gibt es nur in einem Vault).
 */
import type { Note, Tag } from '@/storage';

export type McpScopeMode = 'all' | 'selected';

export interface McpScope {
  /** `all` = alle Dokumente des offenen Vaults · `selected` = nur, was unten steht. */
  mode: McpScopeMode;
  /** Freigegebene Dokumente je Vault-Schlüssel (`folder:…` bzw. `app:…`), Unterseiten inklusive. */
  notes: Record<string, string[]>;
  /** Tagesnotizen (Tag „Tagesnotiz“) zusätzlich freigeben. */
  daily: boolean;
}

export const DEFAULT_SCOPE: McpScope = { mode: 'all', notes: {}, daily: false };

/** Name des Tags der Tagesnotizen (wie in `app/dailyNote.ts`). */
export const DAILY_TAG_NAME = 'Tagesnotiz';

/** Gespeicherte, evtl. ältere oder kaputte Angaben in eine gültige Freigabe verwandeln. Ohne Angabe: alles (wie bisher). */
export function normalizeScope(raw: unknown): McpScope {
  if (!raw || typeof raw !== 'object') return DEFAULT_SCOPE;
  const r = raw as Partial<McpScope>;
  const notes: Record<string, string[]> = {};
  if (r.notes && typeof r.notes === 'object') {
    for (const [k, v] of Object.entries(r.notes)) if (Array.isArray(v)) notes[k] = v.filter((x): x is string => typeof x === 'string');
  }
  return { mode: r.mode === 'selected' ? 'selected' : 'all', notes, daily: r.daily === true };
}

/** Freigegebene Dokumente (ohne Unterseiten) im Vault `vault`. */
export const sharedIds = (scope: McpScope, vault: string): string[] => scope.notes[vault] ?? [];

/** Neue Freigabe mit geänderter Auswahl für einen Vault. */
export function withShared(scope: McpScope, vault: string, ids: string[]): McpScope {
  return { ...scope, notes: { ...scope.notes, [vault]: [...new Set(ids)] } };
}

/** Prüfer: Darf ein Agent diese Notiz sehen? */
export function scopeFilter(notes: Note[], tags: Tag[], scope: McpScope, vault: string): (note: Note) => boolean {
  if (scope.mode === 'all') return () => true;
  const shared = new Set(sharedIds(scope, vault));
  const daily = scope.daily ? new Set(tags.filter((t) => t.name.trim().toLowerCase() === DAILY_TAG_NAME.toLowerCase()).map((t) => t.id)) : new Set<string>();
  const byId = new Map(notes.map((n) => [n.id, n]));
  const memo = new Map<string, boolean>();

  const visible = (note: Note): boolean => {
    const known = memo.get(note.id);
    if (known !== undefined) return known;
    // Nach oben laufen, bis eine freigegebene Notiz kommt (Schleifen abfangen).
    const path: string[] = [];
    let cur: Note | undefined = note;
    let result = false;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const hit = memo.get(cur.id);
      if (hit !== undefined) {
        result = hit;
        break;
      }
      path.push(cur.id);
      if (shared.has(cur.id) || cur.tags.some((t) => daily.has(t))) {
        result = true;
        break;
      }
      const parent: string | null | undefined = cur.parentId;
      cur = parent && parent !== cur.id ? byId.get(parent) : undefined;
    }
    for (const id of path) memo.set(id, result);
    return result;
  };
  return visible;
}

/** Die Notizen, die ein Agent sehen darf, in der Reihenfolge von `notes`. */
export function visibleNotes(notes: Note[], tags: Tag[], scope: McpScope, vault: string): Note[] {
  const ok = scopeFilter(notes, tags, scope, vault);
  return notes.filter(ok);
}

/** Wie viele Dokumente insgesamt freigegeben sind (mit Unterseiten und Tagesnotizen). */
export const visibleCount = (notes: Note[], tags: Tag[], scope: McpScope, vault: string) => visibleNotes(notes, tags, scope, vault).length;
