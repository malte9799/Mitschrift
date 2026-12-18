import { describe, expect, it, vi } from 'vitest';
import { blockTypes } from '@/editor/blockTypes';
import { handbuchPages, pageIds } from '@/app/handbuch/registry';
import type { DebugDoc } from './debugDocs';

// Die Editor-Module fassen beim Laden `window`/`document` an; für reine Datenprüfungen genügt ein Platzhalter.
vi.hoisted(async () => {
  // @ts-expect-error reiner Seiteneffekt-Import ohne Typen
  await import('fake-indexeddb/auto'); // vor den Platzhaltern, sonst landet `indexedDB` in ihnen
  const noop: unknown = new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : noop),
    apply: () => noop,
    construct: () => noop as object,
  });
  for (const name of ['window', 'document', 'localStorage']) vi.stubGlobal(name, noop);
});

/** Hält Debug-Dokumente und Handbuch mit den Blöcken Schritt. */
const debugDocs = Object.values(import.meta.glob<{ default: DebugDoc }>('./docs/*.ts', { eager: true })).map((m) => m.default);
const handbook = JSON.stringify(handbuchPages.map((page) => [page.title, page.blurb, page.doc(pageIds)]));

describe('jeder Block', () => {
  it('hat ein Debug-Dokument (src/debug/docs/<key>.ts, Feld `blocks`)', () => {
    const covered = new Set(debugDocs.flatMap((d) => d.blocks ?? []));
    expect(blockTypes.map((b) => b.id).filter((id) => !covered.has(id))).toEqual([]);
  });

  it('steht mit seinem Namen im Handbuch (src/app/handbuch/pages/)', () => {
    expect(blockTypes.map((b) => b.label).filter((label) => !handbook.includes(label))).toEqual([]);
  });
});

// Nur echte Textknoten: `attrs.text` (z. B. eine leere Fußnote) darf leer sein.
const hasEmptyText = (node: unknown): boolean => {
  const n = node as { type?: string; text?: string; content?: unknown[] };
  return (n.type === 'text' && !n.text) || (n.content ?? []).some(hasEmptyText);
};

it('Debug-Dokumente enthalten keine leeren Textknoten (sonst lädt der Editor die ganze Notiz leer)', () => {
  const ids = Object.fromEntries(debugDocs.map((d) => [d.key, d.key]));
  const broken = debugDocs.filter((d) => hasEmptyText(typeof d.doc === 'function' ? d.doc(ids) : d.doc));
  expect(broken.map((d) => d.key)).toEqual([]);
});
