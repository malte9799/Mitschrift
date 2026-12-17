import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { billingCheckout, billingInfo, billingPortal, billingWebhook, cancelUserSubscription } from '../src/billing/routes';
import { POLAR_API_VERSION, normalizePolarEvent, verifySignature } from '../src/billing/polar';
import { createSpace, type HttpError } from '../src/spaces';
import type { Env } from '../src/env';
import { addUser, status, testDb } from './testDb';

const MONTHLY = 'prod-monthly';
const YEARLY = 'prod-yearly';
// Standard Webhooks: `whsec_` + Base64 des Schlüssels.
const RAW_KEY = Buffer.from('polar-test-key-0123456789abcdef');
const SECRET = `whsec_${RAW_KEY.toString('base64')}`;
const env = {
  POLAR_ACCESS_TOKEN: 'polar_oat_fake',
  POLAR_WEBHOOK_SECRET: SECRET,
  POLAR_PRODUCT_MONTHLY: MONTHLY,
  POLAR_PRODUCT_YEARLY: YEARLY,
  BETTER_AUTH_URL: 'https://notes.example.test',
} as Env;

const sign = (key: Buffer | string, id: string, ts: number | string, body: string) => `v1,${createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`;
const nowS = () => Math.floor(Date.now() / 1000);

function subPayload(type: string, over: Record<string, unknown> = {}, user = 'alice') {
  return {
    type,
    timestamp: '2030-01-01T00:00:00Z',
    api_version: POLAR_API_VERSION,
    data: {
      id: 'sub_1',
      status: 'active',
      product_id: MONTHLY,
      customer_id: 'cus_1',
      customer: { id: 'cus_1', external_id: user },
      current_period_end: '2031-01-01T00:00:00Z',
      cancel_at_period_end: false,
      ended_at: null,
      modified_at: '2030-01-01T00:00:00Z',
      ...over,
    },
  };
}

const hook = (payload: unknown, id: string, opts: { secretKey?: Buffer | string; ts?: number } = {}) => {
  const body = JSON.stringify(payload);
  const ts = opts.ts ?? nowS();
  return new Request('http://x/api/billing/webhook/polar', {
    method: 'POST',
    body,
    headers: { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': sign(opts.secretKey ?? RAW_KEY, id, ts, body) },
  });
};

let t: ReturnType<typeof testDb>;
const row = () => t.raw.prepare("SELECT * FROM subscription WHERE user_id = 'alice'").get() as Record<string, unknown> | undefined;
const send = (payload: unknown, id: string) => billingWebhook(t.db, 'polar', hook(payload, id), env);

beforeEach(() => {
  t = testDb();
  addUser(t.raw, 'alice');
});
afterEach(() => vi.unstubAllGlobals());

describe('Polar: Webhook-Signatur', () => {
  const body = '{"type":"subscription.created"}';
  const h = (sig: string, ts: number | string = nowS(), id = 'evt_1') => new Headers({ 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': sig });

  it('gültig (Standard Webhooks, Base64-Schlüssel)', async () => {
    const ts = nowS();
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', ts, body), ts), body)).toBe(true);
  });
  it('gültig auch mit mehreren Signaturen und für ältere Endpunkte (Schlüssel = UTF-8 des ganzen Geheimnisses)', async () => {
    const ts = nowS();
    expect(await verifySignature(SECRET, h(`v1,AAAA ${sign(RAW_KEY, 'evt_1', ts, body)}`, ts), body)).toBe(true);
    expect(await verifySignature(SECRET, h(sign(SECRET, 'evt_1', ts, body), ts), body)).toBe(true);
  });
  it('falsches Geheimnis, veränderter Inhalt, andere ID, fehlende Köpfe', async () => {
    const ts = nowS();
    expect(await verifySignature(SECRET, h(sign(Buffer.from('anderer-schluessel'), 'evt_1', ts, body), ts), body)).toBe(false);
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', ts, body), ts), body + ' ')).toBe(false);
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', ts, body), ts, 'evt_2'), body)).toBe(false);
    expect(await verifySignature(SECRET, new Headers(), body)).toBe(false);
    expect(await verifySignature(SECRET, h('v2,AAAA', ts), body)).toBe(false);
  });
  it('Zeitstempel: über 5 Minuten alt oder in der Zukunft wird abgelehnt', async () => {
    const old = nowS() - 301;
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', old, body), old), body)).toBe(false);
    const future = nowS() + 301;
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', future, body), future), body)).toBe(false);
    const ok = nowS() - 290;
    expect(await verifySignature(SECRET, h(sign(RAW_KEY, 'evt_1', ok, body), ok), body)).toBe(true);
  });
  it('Endpunkt: ungültige Signatur 403, kaputtes JSON 400, ohne Geheimnis 404', async () => {
    const bad = hook(subPayload('subscription.created'), 'e1', { secretKey: Buffer.from('falsch') });
    expect(await status(billingWebhook(t.db, 'polar', bad, env))).toBe(403);
    const ts = nowS();
    const broken = new Request('http://x', { method: 'POST', body: '{', headers: { 'webhook-id': 'e2', 'webhook-timestamp': String(ts), 'webhook-signature': sign(RAW_KEY, 'e2', ts, '{') } });
    expect(await status(billingWebhook(t.db, 'polar', broken, env))).toBe(400);
    expect(await status(billingWebhook(t.db, 'polar', hook(subPayload('subscription.created'), 'e3'), { ...env, POLAR_WEBHOOK_SECRET: undefined }))).toBe(404);
    expect(row()).toBeUndefined();
  });
});

describe('Polar: Ereignisse', () => {
  it('created/active: Abo aktiv, Kennungen, Plan aus der Produkt-ID', async () => {
    expect(await send(subPayload('subscription.created'), 'e1')).toEqual({ ok: true, result: 'applied' });
    expect(row()).toMatchObject({ provider: 'polar', plan: 'monthly', status: 'active', provider_customer_id: 'cus_1', provider_subscription_id: 'sub_1', current_period_end: Date.parse('2031-01-01T00:00:00Z'), cancel_at_period_end: 0 });
    await send(subPayload('subscription.active', { product_id: YEARLY, modified_at: '2030-01-02T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ plan: 'yearly', status: 'active' });
  });

  it('updated: neue Laufzeit (Verlängerung)', async () => {
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.updated', { current_period_end: '2031-02-01T00:00:00Z', modified_at: '2030-02-01T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ status: 'active', current_period_end: Date.parse('2031-02-01T00:00:00Z') });
  });

  it('canceled (zum Laufzeitende): gekündigt, aber bis zum Ende berechtigt; uncanceled hebt es auf', async () => {
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.canceled', { cancel_at_period_end: true, modified_at: '2030-01-03T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ status: 'canceled', cancel_at_period_end: 1, current_period_end: Date.parse('2031-01-01T00:00:00Z') });
    await send(subPayload('subscription.uncanceled', { modified_at: '2030-01-04T00:00:00Z' }), 'e3');
    expect(row()).toMatchObject({ status: 'active', cancel_at_period_end: 0 });
  });

  it('revoked / ended_at / Status canceled: beendet', async () => {
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.revoked', { status: 'canceled', ended_at: '2030-03-01T00:00:00Z', modified_at: '2030-03-01T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ status: 'ended', ended_at: Date.parse('2030-03-01T00:00:00Z') });
    const ev = normalizePolarEvent('x', subPayload('subscription.updated', { status: 'canceled' }), env);
    expect(ev?.type).toBe('ended');
  });

  it('past_due: nicht berechtigt', async () => {
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.past_due', { status: 'past_due', modified_at: '2030-01-05T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ status: 'past_due' });
  });

  it('cycled (Verlängerung), paused (nicht berechtigt), resumed (wieder berechtigt)', async () => {
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.cycled', { current_period_end: '2031-02-01T00:00:00Z', modified_at: '2030-02-01T00:00:00Z' }), 'e2');
    expect(row()).toMatchObject({ status: 'active', current_period_end: Date.parse('2031-02-01T00:00:00Z') });
    await send(subPayload('subscription.paused', { status: 'paused', paused_at: '2030-02-10T00:00:00Z', modified_at: '2030-02-10T00:00:00Z' }), 'e3');
    expect(row()).toMatchObject({ status: 'past_due' });
    expect(await billingInfo(t.db, env, 'alice')).toMatchObject({ active: false });
    expect(await status(createSpace(t.db, 'alice'))).toBe(403);
    await send(subPayload('subscription.resumed', { current_period_end: '2031-03-01T00:00:00Z', modified_at: '2030-03-01T00:00:00Z' }), 'e4');
    expect(row()).toMatchObject({ status: 'active', current_period_end: Date.parse('2031-03-01T00:00:00Z') });
    expect(await status(createSpace(t.db, 'alice'))).toBe(0);
  });

  it('Idempotenz: dieselbe webhook-id wirkt nur einmal', async () => {
    await send(subPayload('subscription.created'), 'e1');
    expect(await send(subPayload('subscription.updated', { status: 'past_due', modified_at: '2030-06-01T00:00:00Z' }), 'e1')).toEqual({ ok: true, result: 'duplicate' });
    expect(row()).toMatchObject({ status: 'active' });
  });

  it('Reihenfolge: ein älteres Ereignis überschreibt kein neueres', async () => {
    await send(subPayload('subscription.revoked', { status: 'canceled', ended_at: '2030-03-01T00:00:00Z', modified_at: '2030-03-01T00:00:00Z' }), 'e2');
    expect(await send(subPayload('subscription.active', { modified_at: '2030-01-01T00:00:00Z' }), 'e1')).toEqual({ ok: true, result: 'stale' });
    expect(row()).toMatchObject({ status: 'ended' });
  });

  it('unbekanntes Konto, unbekanntes Produkt, nicht bezahlte Abos, fremde Ereignisse: quittiert und ignoriert', async () => {
    expect(await send(subPayload('subscription.created', {}, 'geloescht'), 'e1')).toEqual({ ok: true, ignored: true });
    expect(await send(subPayload('subscription.created', { product_id: 'anderes' }), 'e2')).toEqual({ ok: true, ignored: true });
    expect(await send(subPayload('subscription.created', { status: 'incomplete' }), 'e3')).toEqual({ ok: true, ignored: true });
    expect(await send({ type: 'order.paid', data: {} }, 'e4')).toEqual({ ok: true, ignored: true });
    expect(await send(subPayload('subscription.created', { customer: { id: 'c', external_id: null } }), 'e5')).toEqual({ ok: true, ignored: true });
    expect(row()).toBeUndefined();
    expect(t.raw.prepare('SELECT COUNT(*) AS n FROM billing_event').get()).toEqual({ n: 0 });
  });

  it('Beta-Zugang bleibt, wenn Polar nur Nicht-Berechtigendes meldet; ein bezahltes Abo ersetzt ihn', async () => {
    t.raw.exec("INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at) VALUES ('alice','beta','beta','active',0,0)");
    expect(await send(subPayload('subscription.revoked', { status: 'canceled', ended_at: '2030-03-01T00:00:00Z' }), 'e1')).toEqual({ ok: true, ignored: true });
    expect(row()).toMatchObject({ provider: 'beta', status: 'active' });
    await send(subPayload('subscription.created'), 'e2');
    expect(row()).toMatchObject({ provider: 'polar', status: 'active' });
  });

  it('Polar inaktiv (ohne Token): Webhook 404, Checkout 501, Info wie bisher', async () => {
    const off = {} as Env;
    expect(await status(billingWebhook(t.db, 'polar', hook(subPayload('subscription.created'), 'e1'), off))).toBe(404);
    expect(await status(billingCheckout(t.db, off, { id: 'alice', email: 'a@x' }, { plan: 'monthly' }, 'http://x'))).toBe(501);
    expect(await billingInfo(t.db, off, 'alice')).toMatchObject({ provider: 'beta', checkoutAvailable: false, portalAvailable: false });
    expect(await billingInfo(t.db, env, 'alice')).toMatchObject({ provider: 'polar', checkoutAvailable: true, portalAvailable: false });
  });

  it('Abo aus Polar gibt Zugriff (Bereich anlegen) und der Entzug sperrt', async () => {
    expect(await status(createSpace(t.db, 'alice'))).toBe(403);
    await send(subPayload('subscription.created'), 'e1');
    expect(await status(createSpace(t.db, 'alice'))).toBe(0);
    await send(subPayload('subscription.revoked', { status: 'canceled', ended_at: '2030-03-01T00:00:00Z', modified_at: '2030-03-01T00:00:00Z' }), 'e2');
    expect(await billingInfo(t.db, env, 'alice')).toMatchObject({ status: 'ended', active: false, portalAvailable: true });
  });
});

describe('Polar: Aufrufe (fetch gemockt)', () => {
  const user = { id: 'alice', email: 'alice@example.com' };
  const mock = (res: Response | Error) => {
    const f = vi.fn(async (..._a: unknown[]) => {
      if (res instanceof Error) throw res;
      return res.clone();
    });
    vi.stubGlobal('fetch', f);
    return f;
  };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const call = (f: ReturnType<typeof mock>) => {
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    return { url, init, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: init.headers as Record<string, string> };
  };

  it('Checkout: Produkt, Konto-ID, E-Mail, success_url aus BETTER_AUTH_URL', async () => {
    const f = mock(json({ url: 'https://polar.example/checkout/1' }));
    expect(await billingCheckout(t.db, env, user, { plan: 'yearly' }, 'http://ignored')).toEqual({ url: 'https://polar.example/checkout/1' });
    const c = call(f);
    expect(c.url).toBe('https://api.polar.sh/v1/checkouts/');
    expect(c.init.method).toBe('POST');
    expect(c.headers).toMatchObject({ Authorization: 'Bearer polar_oat_fake', 'Polar-Version': POLAR_API_VERSION });
    expect(c.body).toEqual({ products: [YEARLY], external_customer_id: 'alice', customer_email: 'alice@example.com', success_url: 'https://notes.example.test/?beta=sync&abo=ok' });
  });

  it('Monatsplan, Sandbox-Adresse, ungültiger Plan', async () => {
    const f = mock(json({ url: 'u' }));
    await billingCheckout(t.db, { ...env, POLAR_SERVER: 'sandbox' } as Env, user, { plan: 'monthly' }, 'http://x');
    expect(call(f).url).toBe('https://sandbox-api.polar.sh/v1/checkouts/');
    expect(call(f).body.products).toEqual([MONTHLY]);
    expect(await status(billingCheckout(t.db, env, user, { plan: 'gratis' }, 'http://x'))).toBe(400);
  });

  it('Checkout: 409, wenn schon ein Polar-Abo läuft (ohne Aufruf bei Polar); nach Ende wieder möglich', async () => {
    const f = mock(json({ url: 'u' }));
    await send(subPayload('subscription.created'), 'e1');
    const err = await billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x').then(() => null, (e: HttpError) => e);
    expect(err?.status).toBe(409);
    expect(err?.code).toBe('already_subscribed');
    expect(f).not.toHaveBeenCalled();
    await send(subPayload('subscription.revoked', { status: 'canceled', ended_at: '2030-03-01T00:00:00Z', modified_at: '2030-03-01T00:00:00Z' }), 'e2');
    expect((await billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x')).url).toBe('u');
  });

  it('Checkout: Fehler von Polar werden 502', async () => {
    mock(json({ detail: 'x' }, 500));
    expect(await status(billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x'))).toBe(502);
    mock(new Error('offline'));
    expect(await status(billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x'))).toBe(502);
  });

  it('Portal: Kundensitzung über die externe Kunden-ID; ohne Polar-Abo 404', async () => {
    const f = mock(json({ customer_portal_url: 'https://polar.example/portal' }));
    expect(await status(billingPortal(t.db, env, user))).toBe(404);
    expect(f).not.toHaveBeenCalled();
    await send(subPayload('subscription.created'), 'e1');
    expect(await billingPortal(t.db, env, user)).toEqual({ url: 'https://polar.example/portal' });
    const c = call(f);
    expect(c.url).toBe('https://api.polar.sh/v1/customer-sessions/');
    expect(c.body).toEqual({ external_customer_id: 'alice' });
    mock(json({}, 404));
    expect(await status(billingPortal(t.db, env, user))).toBe(404);
  });

  it('Konto löschen: widerruft das Abo sofort (DELETE); Fehler brechen ab', async () => {
    await send(subPayload('subscription.created'), 'e1');
    const f = mock(json({}));
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
    const c = call(f);
    expect(c.url).toBe('https://api.polar.sh/v1/subscriptions/sub_1');
    expect(c.init.method).toBe('DELETE');
    mock(json({}, 409)); // schon beendet
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
    mock(json({}, 500));
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    mock(new Error('offline'));
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    // Polar nicht eingerichtet, Abo läuft dort: abbrechen statt weiter abzubuchen.
    expect(await status(cancelUserSubscription(t.db, 'alice', {}))).toBe(502);
  });
});
