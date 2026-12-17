import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asideExcluded, asideGroups } from './blocksAsideLayout';

// Die Blocktypen kommen aus dem `BlockTypeId`-Typ in blockTypes.ts. Das Modul selbst zieht den ganzen Editor
// (IndexedDB, window …) mit und lässt sich ohne Browser nicht laden – darum wird der Typ aus dem Quelltext gelesen.
const source = readFileSync(new URL('./blockTypes.ts', import.meta.url), 'utf8');
const union = source.slice(source.indexOf('export type BlockTypeId'), source.indexOf('export type BlockCategory'));
const allIds = [...union.matchAll(/\|\s*'(\w+)'/g)].map((m) => m[1]);
const placed = asideGroups.flatMap((g) => g.tiles.flatMap((t) => t.variants.map((v) => v.id as string)));

describe('Einfügen-Leiste', () => {
  it('liest die Blocktypen ein', () => {
    expect(allIds.length).toBeGreaterThan(40);
  });

  it('zeigt jeden Blocktyp (oder führt ihn bewusst als ausgeschlossen) – neue Blöcke dürfen nicht untergehen', () => {
    const missing = allIds.filter((id) => !placed.includes(id) && !(asideExcluded as string[]).includes(id));
    expect(missing).toEqual([]);
  });

  it('platziert keinen Blocktyp doppelt und kennt keine fremden', () => {
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed.filter((id) => !allIds.includes(id))).toEqual([]);
  });
});
