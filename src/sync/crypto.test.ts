import { describe, expect, it } from 'vitest';
import { decrypt, deriveKeys, docIdFor, encrypt, generateSecret, pack, unpack } from './crypto';

describe('crypto', () => {
  it('ver- und entschlüsselt (Roundtrip), IV ist zufällig', async () => {
    const keys = await deriveKeys(generateSecret());
    const plain = new TextEncoder().encode('Geheime Notiz');
    const a = await encrypt(keys, plain);
    const b = await encrypt(keys, plain);
    expect(a).not.toEqual(b);
    expect(new TextDecoder().decode(await decrypt(keys, a))).toBe('Geheime Notiz');
  });

  it('falscher Schlüssel und veränderte Daten schlagen fehl', async () => {
    const k1 = await deriveKeys(generateSecret());
    const k2 = await deriveKeys(generateSecret());
    const ct = await encrypt(k1, new Uint8Array([1, 2, 3]));
    await expect(decrypt(k2, ct)).rejects.toThrow();
    ct[ct.length - 1] ^= 1;
    await expect(decrypt(k1, ct)).rejects.toThrow();
  });

  it('Dokument-ID ist stabil, schlüsselabhängig und verrät die Notiz-ID nicht', async () => {
    const secret = generateSecret();
    const k = await deriveKeys(secret);
    const id = await docIdFor(k, 'n:meine-notiz-id');
    expect(await docIdFor(await deriveKeys(secret), 'n:meine-notiz-id')).toBe(id);
    expect(await docIdFor(await deriveKeys(generateSecret()), 'n:meine-notiz-id')).not.toBe(id);
    expect(await docIdFor(k, 'n:andere')).not.toBe(id);
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(id).not.toContain('meine-notiz-id');
  });

  it('pack/unpack behält Schlüssel und Nutzdaten', () => {
    const r = unpack(pack('n:äöü', new Uint8Array([5, 6, 7])));
    expect(r.docKey).toBe('n:äöü');
    expect([...r.payload]).toEqual([5, 6, 7]);
  });

  it('lehnt ungültige Geheimnisse ab', async () => {
    await expect(deriveKeys('zu-kurz')).rejects.toThrow();
  });
});
