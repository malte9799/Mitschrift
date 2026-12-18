import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntitlementCache, entitlement, isEntitled, spaceEntitled, type SubStatus } from '../src/billing/entitlement';
import { applyEvent } from '../src/billing/events';
import { billingCheckout, billingInfo, billingPortal, billingWebhook } from '../src/billing/routes';
import { betaProvider, type NormalizedEvent } from '../src/billing/provider';
import { PAUSED_MESSAGE, handleClientMessage, toB64 } from '../src/protocol';
import { SpaceStore } from '../src/store';
import { HttpError, acceptInvite, createInvite, createSpace, getRole, grantMemberKeys } from '../src/spaces';
import type { Env } from '../src/env';
import { memorySql } from './nodeSql';
import { addUser, status, testDb } from './testDb';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const INV = { encSecret: 'ZW5jcnlwdGVk'.repeat(5), keyVersion: 1 };
const PROOF = 'Q'.repeat(43);
const env = {} as Env;

let t: ReturnType<typeof testDb>;
const setSub = (user: string, st: SubStatus | null, periodEnd: number | null = null, provider = 'beta') => {
  t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run(user);
  if (st) t.raw.prepare('INSERT INTO subscription (user_id, provider, plan, status, current_period_end, cancel_at_period_end, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(user, provider, 'monthly', st, periodEnd);
};

beforeEach(() => {
  t = testDb();
  for (const u of ['owner', 'member', 'nosub']) addUser(t.raw, u);
});

/** Zustände des Abos: erwarteter Zugang zum Anlegen/Teilen. */
const STATES: [string, SubStatus | null, number | null, boolean][] = [
  ['kein Abo', null, null, false],
  ['aktiv', 'active', null, true],
  ['Testzeit', 'trialing', NOW + DAY, true],
  ['gekündigt, Laufzeit läuft noch', 'canceled', NOW + DAY, true],
  ['gekündigt, Laufzeit vorbei', 'canceled', NOW - DAY, false],
  ['gekündigt ohne Laufzeitende', 'canceled', null, false],
  ['Zahlungsverzug', 'past_due', NOW + DAY, false],
  ['beendet', 'ended', null, false],
];

describe('Regeln je Abo-Zustand', () => {
  for (const [name, st, end, ok] of STATES) {
    it(`${name}: ${ok ? 'Anlegen und Einladen erlaubt' : 'Anlegen und Einladen 403 subscription_required'}`, async () => {
      expect(isEntitled(st ? { status: st, current_period_end: end } : null, NOW)).toBe(ok);
      setSub('nosub', st, end);
      expect(await entitlement(t.db, 'nosub', NOW)).toBe(ok);
      const err = await createSpace(t.db, 'nosub', {}, NOW).then(() => null, (e) => e as HttpError);
      if (ok) expect(err).toBeNull();
      else {
        expect(err?.status).toBe(403);
        expect(err?.code).toBe('subscription_required');
      }
    });

    it(`${name}: Einladungen erstellen ${ok ? 'geht' : 'gesperrt'} (Bereich war vorher angelegt)`, async () => {
      setSub('owner', 'active');
      const { id } = await createSpace(t.db, 'owner', {}, NOW);
      setSub('owner', st, end);
      expect(await status(createInvite(t.db, id, 'owner', 'editor', INV, NOW))).toBe(ok ? 0 : 403);
    });

    it(`${name}: Bereich des Besitzers ${ok ? 'beschreibbar' : 'pausiert (Schreiben abgelehnt, Lesen bleibt)'}`, async () => {
      setSub('owner', 'active');
      const { id } = await createSpace(t.db, 'owner', {}, NOW);
      setSub('owner', st, end);
      const paused = !(await spaceEntitled(t.db, id, NOW));
      expect(paused).toBe(!ok);
      const store = new SpaceStore(memorySql());
      const reply = JSON.parse(handleClientMessage(store, JSON.stringify({ t: 'update', id: 1, docId: 'd1', data: toB64(new Uint8Array([1, 2])) }), 'editor', paused).reply!);
      if (ok) expect(reply.t).toBe('ack');
      else expect(reply).toMatchObject({ t: 'error', id: 1, code: 'paused', message: PAUSED_MESSAGE });
      // Aufholen und Präsenz bleiben auch pausiert erlaubt.
      expect(handleClientMessage(store, JSON.stringify({ t: 'aware', data: 'AAAA' }), 'editor', paused).broadcast).toBeTruthy();
    });
  }

  it('Beta-Zugang zählt als aktiv', async () => {
    setSub('nosub', 'active', null, 'beta');
    expect(await createSpace(t.db, 'nosub', {}, NOW).then(() => 0, () => -1)).toBe(0);
  });

  it('Mitarbeiter ohne Abo können beitreten und bearbeiten, solange der Besitzer ein Abo hat', async () => {
    setSub('owner', 'active');
    const { id } = await createSpace(t.db, 'owner', {}, NOW);
    const inv = await createInvite(t.db, id, 'owner', 'editor', INV, NOW);
    setSub('member', null);
    expect((await acceptInvite(t.db, 'member', inv.token, PROOF, NOW)).status).toBe('pending_key');
    await grantMemberKeys(t.db, id, 'owner', 'member', [{ version: 1, wrapped: 'V1'.repeat(10) }]);
    expect(await getRole(t.db, id, 'member')).toBe('editor');
    expect(await spaceEntitled(t.db, id, NOW)).toBe(true);
    // Besitzer kündigt/endet: Mitglied bleibt Mitglied (liest weiter), schreiben ist pausiert.
    setSub('owner', 'ended');
    expect(await getRole(t.db, id, 'member')).toBe('editor');
    expect(await spaceEntitled(t.db, id, NOW)).toBe(false);
    // Wieder abonniert: es geht weiter.
    setSub('owner', 'active');
    expect(await spaceEntitled(t.db, id, NOW)).toBe(true);
  });

  it('ein Mitglied ohne Abo darf selbst keinen Bereich anlegen oder einladen', async () => {
    setSub('owner', 'active');
    const { id } = await createSpace(t.db, 'owner', {}, NOW);
    expect(await status(createSpace(t.db, 'member', {}, NOW))).toBe(403);
    expect(await status(createInvite(t.db, id, 'member', 'viewer', INV, NOW))).toBe(403);
  });
});

describe('Abo-Zwischenspeicher', () => {
  it('fragt höchstens einmal je Minute und je Bereich; gleichzeitige Fragen teilen sich eine Abfrage', async () => {
    let now = 0;
    const load = vi.fn(async () => true);
    const c = new EntitlementCache(load, 60_000, () => now);
    await Promise.all([c.get('a'), c.get('a'), c.get('a')]);
    expect(load).toHaveBeenCalledTimes(1);
    now = 59_000;
    await c.get('a');
    expect(load).toHaveBeenCalledTimes(1);
    await c.get('b');
    expect(load).toHaveBeenCalledTimes(2);
    now = 61_000;
    load.mockResolvedValueOnce(false);
    expect(await c.get('a')).toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('bei einem Fehler der Abfrage gilt der letzte Stand, sonst „erlaubt“', async () => {
    let now = 0;
    const load = vi.fn<(id: string) => Promise<boolean>>().mockRejectedValue(new Error('D1 weg'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const c = new EntitlementCache(load, 60_000, () => now);
    expect(await c.get('a')).toBe(true);
    load.mockResolvedValueOnce(false);
    now = 100_000;
    expect(await c.get('a')).toBe(false);
    load.mockRejectedValueOnce(new Error('D1 weg'));
    now = 200_000;
    expect(await c.get('a')).toBe(false);
    warn.mockRestore();
  });
});

const ev = (over: Partial<NormalizedEvent> = {}): NormalizedEvent => ({ id: 'e1', provider: 'test', type: 'created', userId: 'owner', occurredAt: 1000, plan: 'monthly', status: 'active', currentPeriodEnd: NOW + 30 * DAY, ...over });
const row = () => t.raw.prepare('SELECT * FROM subscription WHERE user_id = ?').get('owner') as Record<string, unknown> | undefined;

describe('Webhook-Normalisierer', () => {
  it('legt das Abo an, kündigt, beendet und startet neu', async () => {
    expect(await applyEvent(t.db, ev({ customerId: 'c1', subscriptionId: 's1' }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'active', plan: 'monthly', provider: 'test', provider_customer_id: 'c1', provider_subscription_id: 's1', cancel_at_period_end: 0, ended_at: null });
    expect(await applyEvent(t.db, ev({ id: 'e2', type: 'canceled', occurredAt: 2000 }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'canceled', cancel_at_period_end: 1, provider_customer_id: 'c1' });
    expect(await entitlement(t.db, 'owner', NOW)).toBe(true);
    expect(await applyEvent(t.db, ev({ id: 'e3', type: 'ended', occurredAt: 3000, currentPeriodEnd: undefined }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'ended', ended_at: 3000 });
    expect(await entitlement(t.db, 'owner', NOW)).toBe(false);
    expect(await applyEvent(t.db, ev({ id: 'e4', type: 'created', occurredAt: 4000 }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'active', ended_at: null });
    expect(await entitlement(t.db, 'owner', NOW)).toBe(true);
  });

  it('dasselbe Ereignis wirkt nur einmal', async () => {
    expect(await applyEvent(t.db, ev())).toBe('applied');
    expect(await applyEvent(t.db, ev({ type: 'ended', status: undefined }))).toBe('duplicate');
    expect(row()).toMatchObject({ status: 'active' });
    expect((t.raw.prepare('SELECT COUNT(*) AS n FROM billing_event').get() as { n: number }).n).toBe(1);
  });

  it('ältere Ereignisse nach einem neueren werden ignoriert (aber vermerkt)', async () => {
    await applyEvent(t.db, ev({ id: 'new', type: 'ended', occurredAt: 5000 }));
    expect(await applyEvent(t.db, ev({ id: 'old', type: 'updated', occurredAt: 4000 }))).toBe('stale');
    expect(row()).toMatchObject({ status: 'ended', updated_at: 5000 });
    expect(await applyEvent(t.db, ev({ id: 'old', type: 'updated', occurredAt: 4000 }))).toBe('duplicate');
  });
});

describe('Abo-Wechsel (applyEvent)', () => {
  it('Ereignisse eines anderen, nicht berechtigenden Abos stufen die Zeile nie herab', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', occurredAt: 1000 }));
    await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', occurredAt: 2000 }));
    expect(await applyEvent(t.db, ev({ id: 'a2', subscriptionId: 'A', type: 'ended', status: undefined, occurredAt: 3000 }))).toBe('foreign');
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'B', updated_at: 2000 });
    // Ein „updated/active“ des alten Abos übernimmt bei berechtigtem Stand nicht.
    expect(await applyEvent(t.db, ev({ id: 'a3', subscriptionId: 'A', type: 'updated', occurredAt: 4000 }))).toBe('foreign');
    expect(row()).toMatchObject({ provider_subscription_id: 'B' });
  });

  it('nicht berechtigter Stand: ein gekündigtes neues Abo mit Restlaufzeit übernimmt, ein beendetes nicht', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', type: 'ended', status: undefined, occurredAt: 5000, currentPeriodEnd: undefined }));
    expect(await applyEvent(t.db, ev({ id: 'x1', subscriptionId: 'X', type: 'ended', status: undefined, occurredAt: 6000 }))).toBe('foreign');
    // Älter als das Ende von A (verspätet zugestellt): übernimmt nicht.
    expect(await applyEvent(t.db, ev({ id: 'b0', subscriptionId: 'B', type: 'canceled', occurredAt: 4000, currentPeriodEnd: Date.now() + DAY }))).toBe('foreign');
    expect(await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', type: 'canceled', occurredAt: 5500, currentPeriodEnd: Date.now() + DAY }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'canceled', provider_subscription_id: 'B', updated_at: 5500 });
  });

  it('gekündigtes, noch laufendes Abo A: jedes gewährende Ereignis von B übernimmt (nicht nur „created“), auch ein älteres', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', occurredAt: 1000 }));
    await applyEvent(t.db, ev({ id: 'a2', subscriptionId: 'A', type: 'canceled', occurredAt: 5000, currentPeriodEnd: Date.now() + DAY }));
    expect(await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', type: 'updated', occurredAt: 3000 }))).toBe('applied');
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'B', updated_at: 5000 });
    // Gegenrichtung: B zuerst, dann das Ende von A: ändert nichts.
    expect(await applyEvent(t.db, ev({ id: 'a3', subscriptionId: 'A', type: 'ended', status: undefined, occurredAt: 6000 }))).toBe('foreign');
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'B' });
  });

  it('aktiver Stand: nur „created“ eines anderen Abos übernimmt, „updated“ nicht', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', occurredAt: 1000 }));
    expect(await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', type: 'updated', occurredAt: 2000 }))).toBe('foreign');
    expect(await applyEvent(t.db, ev({ id: 'b2', subscriptionId: 'B', type: 'created', occurredAt: 2500 }))).toBe('applied');
    expect(row()).toMatchObject({ provider_subscription_id: 'B' });
  });

  it('verspätetes Ereignis eines alten Abos stellt den Zugang nach dem Ende des neueren nicht wieder her', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', occurredAt: 1000 }));
    await applyEvent(t.db, ev({ id: 'a2', subscriptionId: 'A', type: 'ended', status: undefined, occurredAt: 2000 }));
    await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', type: 'created', occurredAt: 3000 }));
    await applyEvent(t.db, ev({ id: 'b2', subscriptionId: 'B', type: 'ended', status: undefined, occurredAt: 4000 }));
    expect(await applyEvent(t.db, ev({ id: 'a3', subscriptionId: 'A', type: 'updated', occurredAt: 3500 }))).toBe('foreign');
    expect(await applyEvent(t.db, ev({ id: 'a4', subscriptionId: 'A', type: 'created', occurredAt: 3600 }))).toBe('foreign');
    expect(row()).toMatchObject({ status: 'ended', provider_subscription_id: 'B' });
    // Ein neueres Abo C nach dem Ende darf wieder übernehmen.
    expect(await applyEvent(t.db, ev({ id: 'c1', subscriptionId: 'C', type: 'created', occurredAt: 5000 }))).toBe('applied');
  });

  it('Gleichzeitigkeit: ändert sich die Zeile zwischen Lesen und Schreiben auf ein anderes Abo, wird nichts überschrieben (stale, vermerkt)', async () => {
    await applyEvent(t.db, ev({ id: 'a1', subscriptionId: 'A', occurredAt: 1000 }));
    // Nach dem Lesen des Stands schiebt ein „gleichzeitiger“ Webhook das Abo C hinein.
    const racing = {
      ...t.db,
      async all(sql: string, ...p: unknown[]) {
        const r = await t.db.all(sql, ...p);
        if (sql.startsWith('SELECT updated_at, provider_subscription_id')) t.raw.prepare("UPDATE subscription SET provider_subscription_id = 'C', updated_at = 1500 WHERE user_id = 'owner'").run();
        return r as never;
      },
    } as typeof t.db;
    expect(await applyEvent(racing, ev({ id: 'b1', subscriptionId: 'B', type: 'created', occurredAt: 2000 }))).toBe('stale');
    expect(row()).toMatchObject({ provider_subscription_id: 'C', updated_at: 1500 });
    expect(await applyEvent(t.db, ev({ id: 'b1', subscriptionId: 'B', type: 'created', occurredAt: 2000 }))).toBe('duplicate');
    // Gleiches Abo, Zeile wurde inzwischen übernommen: ebenfalls verworfen.
    const racing2 = {
      ...t.db,
      async all(sql: string, ...p: unknown[]) {
        const r = await t.db.all(sql, ...p);
        if (sql.startsWith('SELECT updated_at, provider_subscription_id')) t.raw.prepare("UPDATE subscription SET provider_subscription_id = 'D' WHERE user_id = 'owner'").run();
        return r as never;
      },
    } as typeof t.db;
    expect(await applyEvent(racing2, ev({ id: 'c1', subscriptionId: 'C', type: 'updated', occurredAt: 3000 }))).toBe('stale');
    expect(row()).toMatchObject({ provider_subscription_id: 'D' });
  });
});

describe('Endpunkte', () => {
  it('GET /api/billing: kein Abo, Beta-Zugang, Checkout nicht verfügbar', async () => {
    expect(await billingInfo(t.db, env, 'owner', NOW)).toMatchObject({ plan: null, status: 'none', active: false, provider: 'beta', checkoutAvailable: false, portalAvailable: false });
    setSub('owner', 'active');
    expect(await billingInfo(t.db, env, 'owner', NOW)).toMatchObject({ plan: 'monthly', status: 'active', active: true, provider: 'beta' });
  });

  it('Checkout und Portal: 501, solange es nur Beta gibt', async () => {
    const user = { id: 'owner', email: 'owner@example.com' };
    expect(await billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x').then(() => 0, (e: HttpError) => e.status)).toBe(501);
    expect(await billingCheckout(t.db, env, user, { plan: 'gratis' }, 'http://x').then(() => 0, (e: HttpError) => e.status)).toBe(400);
    expect(await billingPortal(t.db, env, user).then(() => 0, (e: HttpError) => e.status)).toBe(501);
    expect(await betaProvider.createCheckout(user, 'monthly', '/').then(() => 0, (e: HttpError) => e.code)).toBe('no_provider');
  });

  it('Webhook: Beta hat keinen (404), unbekannte Anbieter auch', async () => {
    const req = new Request('http://x/api/billing/webhook/beta', { method: 'POST', body: '{}' });
    expect(await billingWebhook(t.db, 'beta', req).then(() => 0, (e: HttpError) => e.status)).toBe(404);
    expect(await billingWebhook(t.db, 'polar', req).then(() => 0, (e: HttpError) => e.status)).toBe(404);
    expect(await billingWebhook(t.db, 'constructor', req).then(() => 0, (e: HttpError) => e.status)).toBe(404);
  });
});
