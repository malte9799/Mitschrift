import { describe, expect, it } from 'vitest';
import { KeyRing, MissingKeyError, decrypt, deriveKeys, docIdFor, encrypt, generateSecret, pack, unpack, versionOf } from './crypto';

const ring = (secrets: Record<number, string>, current?: number) => KeyRing.fromSecrets(secrets, current);

describe('crypto', () => {
  it('ver- und entschlüsselt (Roundtrip), IV ist zufällig', async () => {
    const keys = await ring({ 1: generateSecret() });
    const plain = new TextEncoder().encode('Geheime Notiz');
    const a = await encrypt(keys, plain);
    const b = await encrypt(keys, plain);
    expect(a).not.toEqual(b);
    expect(new TextDecoder().decode(await decrypt(keys, a))).toBe('Geheime Notiz');
  });

  it('falscher Schlüssel und veränderte Daten schlagen fehl', async () => {
    const k1 = await ring({ 1: generateSecret() });
    const k2 = await ring({ 1: generateSecret() });
    const ct = await encrypt(k1, new Uint8Array([1, 2, 3]));
    await expect(decrypt(k2, ct)).rejects.toThrow();
    ct[ct.length - 1] ^= 1;
    await expect(decrypt(k1, ct)).rejects.toThrow();
  });

  it('jede Nachricht trägt ihre Schlüssel-Version; alte bleiben lesbar', async () => {
    const s1 = generateSecret();
    const s2 = generateSecret();
    const r1 = await ring({ 1: s1 });
    const old = await encrypt(r1, new TextEncoder().encode('alt'));
    expect(versionOf(old)).toBe(1);
    const r2 = await ring({ 1: s1, 2: s2 });
    expect(r2.current).toBe(2);
    const fresh = await encrypt(r2, new TextEncoder().encode('neu'));
    expect(versionOf(fresh)).toBe(2);
    expect(new TextDecoder().decode(await decrypt(r2, old))).toBe('alt');
    expect(new TextDecoder().decode(await decrypt(r2, fresh))).toBe('neu');
  });

  it('wer Version 2 nicht kennt, kann Nachrichten ab Version 2 nicht lesen (entferntes Mitglied)', async () => {
    const s1 = generateSecret();
    const r2 = await ring({ 1: s1, 2: generateSecret() });
    const removed = await ring({ 1: s1 });
    const fresh = await encrypt(r2, new Uint8Array([9, 9, 9]));
    await expect(decrypt(removed, fresh)).rejects.toBeInstanceOf(MissingKeyError);
    // Auch mit nachgetragenem, falschem Schlüssel keine Chance.
    await removed.add(2, generateSecret());
    await expect(decrypt(removed, fresh)).rejects.toThrow();
  });

  it('Nachrichten ohne Kopf (Phase 1) bleiben mit Version 1 lesbar', async () => {
    const s1 = generateSecret();
    const k = await deriveKeys(s1);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.aes, new Uint8Array([4, 5, 6])));
    const legacy = new Uint8Array([...iv, ...ct]);
    expect([...(await decrypt(await ring({ 1: s1, 2: generateSecret() }), legacy))]).toEqual([4, 5, 6]);
  });

  it('Dokument-ID ist stabil, schlüsselabhängig und verrät die Notiz-ID nicht', async () => {
    const secret = generateSecret();
    const k = await ring({ 1: secret });
    const id = await docIdFor(k, 'n:meine-notiz-id');
    expect(await docIdFor(await ring({ 1: secret }), 'n:meine-notiz-id')).toBe(id);
    expect(await docIdFor(await ring({ 1: generateSecret() }), 'n:meine-notiz-id')).not.toBe(id);
    expect(await docIdFor(k, 'n:andere')).not.toBe(id);
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(id).not.toContain('meine-notiz-id');
  });

  it('Dokument-IDs bleiben über Rotationen stabil (hängen nur an Version 1)', async () => {
    const s1 = generateSecret();
    const before = await docIdFor(await ring({ 1: s1 }), 'n:a');
    const after = await docIdFor(await ring({ 1: s1, 2: generateSecret(), 3: generateSecret() }), 'n:a');
    expect(after).toBe(before);
  });

  it('pack/unpack behält Schlüssel und Nutzdaten', () => {
    const r = unpack(pack('n:äöü', new Uint8Array([5, 6, 7])));
    expect(r.docKey).toBe('n:äöü');
    expect([...r.payload]).toEqual([5, 6, 7]);
  });

  it('lehnt ungültige Geheimnisse und fehlende Version 1 ab', async () => {
    await expect(deriveKeys('zu-kurz')).rejects.toThrow();
    await expect(ring({ 2: generateSecret() })).rejects.toThrow();
  });
});
