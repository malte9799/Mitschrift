import { describe, expect, it } from 'vitest';
import { compactDoc, handleClientMessage, listUpdates, toB64 } from '../src/protocol';
import { MAX_UPDATE_BYTES, SpaceStore } from '../src/store';
import { memorySql } from './nodeSql';

const upd = (docId: string, bytes: number[], id = 1) => JSON.stringify({ t: 'update', id, docId, data: toB64(new Uint8Array(bytes)) });

describe('SpaceStore / Protokoll', () => {
  it('speichert Updates, bestätigt mit Nummer und reicht sie weiter', () => {
    const store = new SpaceStore(memorySql());
    const r1 = handleClientMessage(store, upd('docA', [1, 2, 3], 7));
    expect(JSON.parse(r1.reply!)).toEqual({ t: 'ack', id: 7, seq: 1 });
    expect(JSON.parse(r1.broadcast!)).toMatchObject({ t: 'update', seq: 1, docId: 'docA' });
    const r2 = handleClientMessage(store, upd('docB', [4], 8));
    expect(JSON.parse(r2.reply!).seq).toBe(2);
  });

  it('liefert das Log seitenweise ab `since`', () => {
    const store = new SpaceStore(memorySql());
    for (let i = 0; i < 5; i++) handleClientMessage(store, upd('d', [i]));
    const p1 = listUpdates(store, 0, 2);
    expect(p1.updates.map((u) => u.seq)).toEqual([1, 2]);
    expect(p1.more).toBe(true);
    const p2 = listUpdates(store, 4, 10);
    expect(p2.updates.map((u) => u.seq)).toEqual([5]);
    expect(p2.more).toBe(false);
    expect(listUpdates(store, 5, 10).updates).toEqual([]);
  });

  it('verdichtet ein Dokument zu einem Schnappschuss, andere bleiben', () => {
    const store = new SpaceStore(memorySql());
    handleClientMessage(store, upd('a', [1]));
    handleClientMessage(store, upd('b', [2]));
    handleClientMessage(store, upd('a', [3]));
    const { seq } = compactDoc(store, { docId: 'a', upToSeq: 3, data: toB64(new Uint8Array([9])) });
    expect(seq).toBe(4);
    const all = listUpdates(store, 0, 10).updates;
    expect(all.map((u) => [u.seq, u.docId])).toEqual([[2, 'b'], [4, 'a']]);
    // Nummern laufen weiter, auch wenn die letzte Zeile verschwand.
    expect(JSON.parse(handleClientMessage(store, upd('a', [5])).reply!).seq).toBe(5);
  });

  it('Präsenz wird weitergereicht, aber nicht gespeichert', () => {
    const store = new SpaceStore(memorySql());
    const r = handleClientMessage(store, JSON.stringify({ t: 'aware', data: 'AAAA' }));
    expect(r.reply).toBeUndefined();
    expect(JSON.parse(r.broadcast!)).toEqual({ t: 'aware', data: 'AAAA' });
    expect(listUpdates(store, 0, 10).updates).toEqual([]);
  });

  it('lehnt zu große, ungültige und unbekannte Nachrichten ab', () => {
    const store = new SpaceStore(memorySql());
    const big = upd('d', Array.from({ length: 1 }, () => 0)).replace(/"data":"[^"]*"/, `"data":"${toB64(new Uint8Array(MAX_UPDATE_BYTES + 1))}"`);
    expect(JSON.parse(handleClientMessage(store, big).reply!).t).toBe('error');
    expect(JSON.parse(handleClientMessage(store, upd('bad id!', [1])).reply!).t).toBe('error');
    expect(JSON.parse(handleClientMessage(store, 'kein json').reply!).t).toBe('error');
    expect(JSON.parse(handleClientMessage(store, JSON.stringify({ t: 'x' })).reply!).t).toBe('error');
    expect(listUpdates(store, 0, 10).updates).toEqual([]);
    expect(() => compactDoc(store, { docId: 'd', upToSeq: 1, data: toB64(new Uint8Array(MAX_UPDATE_BYTES + 1)) })).toThrow();
  });

  it('Seiten haben ein Byte-Budget (mindestens eine Zeile), `more` führt zum Rest', () => {
    const store = new SpaceStore(memorySql());
    for (let i = 0; i < 5; i++) store.append('d', new Uint8Array(100));
    const p1 = store.list(0, 500, 250);
    expect(p1.updates.map((u) => u.seq)).toEqual([1, 2]);
    expect(p1.more).toBe(true);
    // Eine einzelne Zeile über dem Budget kommt trotzdem (sonst käme der Client nie weiter).
    const p2 = store.list(2, 500, 10);
    expect(p2.updates.map((u) => u.seq)).toEqual([3]);
    expect(p2.more).toBe(true);
    const all: number[] = [];
    let since = 0;
    for (;;) {
      const p = store.list(since, 500, 250);
      all.push(...p.updates.map((u) => u.seq));
      since = p.updates[p.updates.length - 1].seq;
      if (!p.more) break;
    }
    expect(all).toEqual([1, 2, 3, 4, 5]);
  });

  it('Verdichten: eine Nummer hinter dem Ende des Logs wird abgelehnt', () => {
    const store = new SpaceStore(memorySql());
    handleClientMessage(store, upd('a', [1]));
    handleClientMessage(store, upd('a', [2]));
    expect(() => compactDoc(store, { docId: 'a', upToSeq: 99, data: toB64(new Uint8Array([9])) })).toThrow();
    expect(() => compactDoc(store, { docId: 'a', upToSeq: -1, data: toB64(new Uint8Array([9])) })).toThrow();
    expect(listUpdates(store, 0, 10).updates.map((u) => u.seq)).toEqual([1, 2]);
    // Die höchste je vergebene Nummer bleibt gültig, auch wenn ihre Zeile verdichtet wurde.
    compactDoc(store, { docId: 'a', upToSeq: 2, data: toB64(new Uint8Array([9])) });
    expect(() => compactDoc(store, { docId: 'a', upToSeq: 3, data: toB64(new Uint8Array([9])) })).not.toThrow();
  });
});
