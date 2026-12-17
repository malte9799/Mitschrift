import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { getAccountKeys, rewrapRecovery, setupAccountKeys, sharedPublicKey } from '../src/accountKeys';
import { HttpError, createSpace, grantMemberKeys, createInvite, acceptInvite, type Db } from '../src/spaces';

function testDb(): { db: Db; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), 'utf8'));
  const db: Db = {
    async all(sql, ...p) {
      return raw.prepare(sql).all(...(p as never[])) as never;
    },
    async batch(stmts) {
      raw.exec('BEGIN');
      for (const [sql, ...p] of stmts) raw.prepare(sql).run(...(p as never[]));
      raw.exec('COMMIT');
    },
  };
  return { db, raw };
}

const status = async (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HttpError ? e.status : -1));
const keys = (n: string) => ({ publicKey: n.repeat(43), encPrivateKey: 'ENCPRIV', wrappedAmkRecovery: 'WRAPPED' });

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob', 'carol']) t.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(u, u, `${u}@example.com`);
  for (const u of ['alice', 'bob', 'carol']) t.raw.prepare("INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at) VALUES (?, 'beta', 'beta', 'active', 0, 0)").run(u);
});

describe('Konto-Schlüssel', () => {
  it('einmal einrichten, abrufen; zweites Einrichten 409; ungültige Werte 400', async () => {
    expect(await getAccountKeys(t.db, 'alice')).toBeNull();
    expect(await status(setupAccountKeys(t.db, 'alice', { ...keys('A'), publicKey: 'kurz' }))).toBe(400);
    expect(await status(setupAccountKeys(t.db, 'alice', { ...keys('A'), encPrivateKey: 'mit Leerzeichen' }))).toBe(400);
    expect(await status(setupAccountKeys(t.db, 'alice', keys('A')))).toBe(0);
    expect(await getAccountKeys(t.db, 'alice')).toEqual(keys('A'));
    expect(await status(setupAccountKeys(t.db, 'alice', keys('B')))).toBe(409);
    expect((await getAccountKeys(t.db, 'alice'))?.publicKey).toBe('A'.repeat(43));
  });

  it('Wiederherstellung neu verpacken: nur mit vorhandenen Schlüsseln, ersetzt die alte', async () => {
    expect(await status(rewrapRecovery(t.db, 'alice', 'NEU'))).toBe(404);
    await setupAccountKeys(t.db, 'alice', keys('A'));
    await rewrapRecovery(t.db, 'alice', 'NEU');
    expect((await getAccountKeys(t.db, 'alice'))?.wrappedAmkRecovery).toBe('NEU');
  });

  it('öffentlicher Schlüssel eines anderen nur bei gemeinsamem Bereich (mit Zugriff)', async () => {
    for (const [u, k] of [['alice', 'A'], ['bob', 'B'], ['carol', 'C']]) await setupAccountKeys(t.db, u, keys(k));
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(sharedPublicKey(t.db, 'alice', 'bob'))).toBe(404);
    const inv = await createInvite(t.db, id, 'alice', 'editor', { encSecret: 'ENC', keyVersion: 1 });
    await acceptInvite(t.db, 'bob', inv.token, 'P'.repeat(43));
    // Wartend zählt noch nicht (und Bob selbst hat noch keinen Zugriff).
    expect(await status(sharedPublicKey(t.db, 'bob', 'alice'))).toBe(404);
    await grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'W' }]);
    expect(await sharedPublicKey(t.db, 'alice', 'bob')).toBe('B'.repeat(43));
    expect(await sharedPublicKey(t.db, 'bob', 'alice')).toBe('A'.repeat(43));
    expect(await status(sharedPublicKey(t.db, 'carol', 'alice'))).toBe(404);
  });
});
