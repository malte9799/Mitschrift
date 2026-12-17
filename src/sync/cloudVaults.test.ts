import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { KeyRing, generateSecret } from './crypto';
import { decryptName, encryptName } from './cloudName';
import { buildCloudList, placeholderName, type ServerSpace } from './cloudVaults';

const ringOf = () => KeyRing.fromSecrets({ 1: generateSecret() });
const b64 = (s: string) => s; // Server liefert Base64url; hier nur durchgereicht

describe('Name des Vaults in der Cloud', () => {
  it('ist verschlüsselt (kein Klartext im Wert), gehört zu genau einem Bereich und lässt sich lesen', async () => {
    const ring = await ringOf();
    const enc = await encryptName(ring, 'SPACE1', 'Schule – Mathe 📚');
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/); // erlaubt der Server (Base64url)
    expect(enc).not.toContain('Schule');
    expect(atob(enc.replace(/-/g, '+').replace(/_/g, '/')).includes('Schule')).toBe(false);
    expect(await decryptName(ring, 'SPACE1', enc)).toBe('Schule – Mathe 📚');
    // Der Server kann den Namen nicht unter einem anderen Bereich ausgeben.
    expect(await decryptName(ring, 'SPACE2', enc)).toBeNull();
    // Falscher Schlüssel, kaputte oder fehlende Daten: kein Name, kein Fehler.
    expect(await decryptName(await ringOf(), 'SPACE1', enc)).toBeNull();
    expect(await decryptName(ring, 'SPACE1', 'AAAA')).toBeNull();
    expect(await decryptName(ring, 'SPACE1', null)).toBeNull();
  });

  it('jede Verschlüsselung sieht anders aus (Zufalls-IV)', async () => {
    const ring = await ringOf();
    expect(await encryptName(ring, 'S', 'Name')).not.toBe(await encryptName(ring, 'S', 'Name'));
  });
});

describe('Liste „In der Cloud“', () => {
  it('entschlüsselt die Namen, zeigt nur eigene aktive Bereiche, die hier noch nicht angelegt sind', async () => {
    const r1 = await ringOf();
    const r2 = await ringOf();
    const spaces: ServerSpace[] = [
      { id: 'S1', role: 'owner', status: 'active', nameEnc: await encryptName(r1, 'S1', 'Schule'), createdAt: 2 },
      { id: 'S2', role: 'owner', status: 'active', nameEnc: await encryptName(r2, 'S2', 'Anatomie'), createdAt: 1 },
      { id: 'LOKAL', role: 'owner', status: 'active', nameEnc: await encryptName(r1, 'LOKAL', 'Schon da'), createdAt: 3 },
      { id: 'FREMD', role: 'editor', status: 'active', nameEnc: b64('x'), createdAt: 4 }, // Teams kommen später
      { id: 'WARTET', role: 'owner', status: 'pending_key', nameEnc: null, createdAt: 5 },
    ];
    const rings: Record<string, KeyRing> = { S1: r1, S2: r2, LOKAL: r1 };
    const list = await buildCloudList(spaces, new Set(['LOKAL']), async (id) => rings[id] ?? null);
    expect(list.map((v) => [v.spaceId, v.name, v.anonymous])).toEqual([
      ['S2', 'Anatomie', false],
      ['S1', 'Schule', false],
    ]);
  });

  it('ältere Bereiche ohne Namen oder mit nicht ladbarem Schlüssel bekommen einen Platzhalter', async () => {
    const r = await ringOf();
    const spaces: ServerSpace[] = [
      { id: 'ABCDEF123456', role: 'owner', status: 'active', nameEnc: null },
      { id: 'GHIJKL654321', role: 'owner', status: 'active', nameEnc: await encryptName(r, 'GHIJKL654321', 'Geheim') },
    ];
    const list = await buildCloudList(spaces, new Set(), async (id) => {
      if (id.startsWith('GHI')) throw new Error('offline');
      return r;
    });
    expect(list.map((v) => [v.name, v.anonymous])).toEqual([
      [placeholderName('ABCDEF123456'), true],
      [placeholderName('GHIJKL654321'), true],
    ]);
  });
});
