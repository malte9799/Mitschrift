import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_PASSKEYS, addPasskey, deletePasskey, listPasskeys } from '../src/passkeys';
import { addUser, status, testDb } from './testDb';

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
});

const body = (id: string, extra: Record<string, unknown> = {}) => ({ credentialId: id, salt: 'S'.repeat(43), wrappedAmk: 'W'.repeat(80), label: 'iPhone', ...extra });

describe('Passkeys (PRF-Verpackung)', () => {
  it('anlegen, auflisten, löschen – nur die eigenen Zeilen', async () => {
    await addPasskey(t.db, 'alice', body('cred-alice'), 5);
    await addPasskey(t.db, 'bob', body('cred-bob', { label: 'Bobs Mac' }), 6);
    expect(await listPasskeys(t.db, 'alice')).toEqual([{ credentialId: 'cred-alice', salt: 'S'.repeat(43), wrappedAmk: 'W'.repeat(80), label: 'iPhone', createdAt: 5 }]);
    expect((await listPasskeys(t.db, 'bob')).map((p) => p.label)).toEqual(['Bobs Mac']);
    // Fremde Passkeys lassen sich nicht löschen (sieht aus wie „gibt es nicht“) und bleiben erhalten.
    expect(await status(deletePasskey(t.db, 'bob', 'cred-alice'))).toBe(404);
    expect(await listPasskeys(t.db, 'alice')).toHaveLength(1);
    await deletePasskey(t.db, 'alice', 'cred-alice');
    expect(await listPasskeys(t.db, 'alice')).toHaveLength(0);
    expect(await listPasskeys(t.db, 'bob')).toHaveLength(1);
  });

  it('derselbe Passkey zweimal: 409; ungültige Werte: 400; Beschriftung wird gekürzt', async () => {
    await addPasskey(t.db, 'alice', body('c1'));
    expect(await status(addPasskey(t.db, 'alice', body('c1')))).toBe(409);
    expect(await status(addPasskey(t.db, 'alice', body('c2', { salt: 'kurz' })))).toBe(400);
    expect(await status(addPasskey(t.db, 'alice', body('c3 mit Leerzeichen')))).toBe(400);
    expect(await status(addPasskey(t.db, 'alice', body('c4', { wrappedAmk: 5 })))).toBe(400);
    await addPasskey(t.db, 'alice', body('c5', { label: 'x'.repeat(200) }));
    expect((await listPasskeys(t.db, 'alice')).find((p) => p.credentialId === 'c5')?.label).toHaveLength(60);
    await addPasskey(t.db, 'alice', body('c6', { label: '  ' }));
    expect((await listPasskeys(t.db, 'alice')).find((p) => p.credentialId === 'c6')?.label).toBe('Passkey');
  });

  it('höchstens zehn je Konto', async () => {
    for (let i = 0; i < MAX_PASSKEYS; i++) await addPasskey(t.db, 'alice', body(`c${i}`));
    expect(await status(addPasskey(t.db, 'alice', body('zu-viel')))).toBe(409);
    expect(await status(addPasskey(t.db, 'bob', body('c0')))).toBe(0); // dieselbe ID bei einem anderen Konto ist erlaubt
  });
});
