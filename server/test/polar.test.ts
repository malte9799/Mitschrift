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
  POLAR_SERVER: 'production',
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

  /** fetch-Antworten nach Methode und Pfad-Anfang; alles andere 404. */
  const route = (table: Record<string, Response | Error>) => {
    const f = vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${String(url).replace('https://api.polar.sh', '')}`;
      const hit = Object.entries(table).find(([k]) => key.startsWith(k));
      const r = hit?.[1] ?? json({}, 404);
      if (r instanceof Error) throw r;
      return r.clone();
    });
    vi.stubGlobal('fetch', f);
    return f;
  };
  const calls = (f: ReturnType<typeof route>) => f.mock.calls.map(([u, i]) => `${(i as RequestInit).method} ${String(u).replace('https://api.polar.sh', '')}`);

  it('Konto löschen: widerruft das Abo sofort (DELETE), weitere aktive Abos und löscht den Polar-Kunden; Fehler brechen ab', async () => {
    await send(subPayload('subscription.created'), 'e1');
    const f = route({ 'GET /v1/subscriptions/': json({ items: [{ id: 'sub_1' }, { id: 'sub_2' }] }), 'DELETE /v1/subscriptions/': json({}), 'DELETE /v1/customers/external/': json({}) });
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
    expect(calls(f)).toEqual(['DELETE /v1/subscriptions/sub_1', 'GET /v1/subscriptions/?external_customer_id=alice&active=true&limit=100', 'DELETE /v1/subscriptions/sub_2', 'DELETE /v1/customers/external/alice']);
    expect(f.mock.calls[0]?.[1]).toHaveProperty('signal');
    // schon beendet (409) und Kunde nicht vorhanden (404): in Ordnung
    route({ 'DELETE /v1/subscriptions/': json({}, 409), 'GET /v1/subscriptions/': json({ items: [] }) });
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
    route({ 'DELETE /v1/subscriptions/': json({}, 500) });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    route({ 'DELETE /v1/subscriptions/': json({}), 'GET /v1/subscriptions/': json({}, 500) });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    // Kundenkonto löschen schlägt fehl (5xx, offline): blockiert nie, die Abos sind ja beendet.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    route({ 'DELETE /v1/subscriptions/': json({}), 'GET /v1/subscriptions/': json({ items: [] }), 'DELETE /v1/customers/external/': json({}, 503) });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    route({ 'DELETE /v1/subscriptions/': json({}), 'GET /v1/subscriptions/': json({ items: [] }), 'DELETE /v1/customers/external/': new Error('offline') });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    warn.mockRestore();
    mock(new Error('offline'));
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    // Polar nicht eingerichtet, Abo läuft dort: abbrechen statt weiter abzubuchen.
    expect(await status(cancelUserSubscription(t.db, 'alice', {}))).toBe(502);
  });

  it('Konto löschen: Widerruf gilt bei 404/409/410/422 und 403 „schon beendet“ als erledigt; 5xx, 429, 401 und anderes 403 blockieren', async () => {
    await send(subPayload('subscription.created'), 'e1');
    const rest = { 'GET /v1/subscriptions/': json({ items: [] }), 'DELETE /v1/customers/external/': json({}) };
    for (const code of [404, 409, 410, 422]) {
      route({ 'DELETE /v1/subscriptions/': json({}, code), ...rest });
      expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    }
    route({ 'DELETE /v1/subscriptions/': json({ detail: 'Subscription is already canceled' }, 403), ...rest });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    for (const code of [500, 502, 503, 429, 401]) {
      route({ 'DELETE /v1/subscriptions/': json({}, code), ...rest });
      expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    }
    route({ 'DELETE /v1/subscriptions/': json({ detail: 'Missing scope' }, 403), ...rest });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    // Zeitüberschreitung/offline bei bekanntem Abo blockiert
    mock(new Error('timeout'));
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
  });

  it('Konto löschen ohne Zeile und ohne Kunden-ID: Ausfälle bei Polar (Abfrage, Kundenlöschung) blockieren nicht', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const code of [500, 429, 403]) {
      route({ 'GET /v1/subscriptions/': json({}, code), 'DELETE /v1/customers/external/': json({}, 500) });
      expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    }
    mock(new Error('offline'));
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(0);
    // Findet die Abfrage aber ein laufendes Abo, das sich nicht widerrufen lässt: blockieren.
    route({ 'GET /v1/subscriptions/': json({ items: [{ id: 'sub_x' }] }), 'DELETE /v1/subscriptions/': json({}, 500) });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    // Mit Zeile (Abo bekannt) blockiert ein Ausfall der Abfrage weiterhin.
    await send(subPayload('subscription.created'), 'e1');
    route({ 'DELETE /v1/subscriptions/': json({}), 'GET /v1/subscriptions/': json({}, 500) });
    expect(await status(cancelUserSubscription(t.db, 'alice', env))).toBe(502);
    warn.mockRestore();
  });

  it('Konto löschen ohne eigene Zeile: Polar fragt nach aktiven Abos der Konto-ID und widerruft sie; ohne Polar nichts', async () => {
    expect(await cancelUserSubscription(t.db, 'alice', {})).toBeNull();
    const f = route({ 'GET /v1/subscriptions/': json({ items: [{ id: 'sub_x' }] }), 'DELETE /v1/subscriptions/': json({}), 'DELETE /v1/customers/external/': json({}) });
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
    expect(calls(f)).toEqual(['GET /v1/subscriptions/?external_customer_id=alice&active=true&limit=100', 'DELETE /v1/subscriptions/sub_x', 'DELETE /v1/customers/external/alice']);
    // Kunde bei Polar unbekannt (404 überall): in Ordnung
    route({});
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'polar' });
  });

  it('Konto löschen mit Beta-Zeile, an der noch eine Polar-Abo-ID hängt: auch bei Polar beenden', async () => {
    t.raw.exec("INSERT INTO subscription (user_id, provider, provider_subscription_id, plan, status, cancel_at_period_end, updated_at) VALUES ('alice','beta','sub_old','beta','active',0,0)");
    const f = route({ 'DELETE /v1/subscriptions/': json({}), 'GET /v1/subscriptions/': json({ items: [] }), 'DELETE /v1/customers/external/': json({}) });
    expect(await cancelUserSubscription(t.db, 'alice', env)).toEqual({ provider: 'beta' });
    expect(calls(f)[0]).toBe('DELETE /v1/subscriptions/sub_old');
    // Polar nicht eingerichtet: lieber abbrechen
    expect(await status(cancelUserSubscription(t.db, 'alice', {}))).toBe(502);
  });

  it('Mehrdeutiges spätes B.created (älter als das Ende von A): Polar fragen; aktiv und eigenes Konto übernimmt, sonst foreign, Ausfall 5xx', async () => {
    await send(subPayload('subscription.created', { id: 'sub_A', modified_at: '2030-01-01T00:00:00Z' }), 'a1');
    await send(subPayload('subscription.revoked', { id: 'sub_A', status: 'canceled', ended_at: '2030-04-01T00:00:00Z', modified_at: '2030-04-01T00:00:00Z' }), 'a2');
    const late = subPayload('subscription.created', { id: 'sub_B', modified_at: '2030-03-01T00:00:00Z' });
    const api = (over: Record<string, unknown>) => json(subPayload('x', { id: 'sub_B', ...over }).data);
    // API-Ausfall: Fehler (5xx), nichts vermerkt, später erneut zugestellt
    route({ 'GET /v1/subscriptions/sub_B': json({}, 500) });
    expect(await status(send(late, 'b1'))).toBe(502);
    mock(new Error('offline'));
    expect(await status(send(late, 'b1'))).toBe(502);
    expect(row()).toMatchObject({ status: 'ended', provider_subscription_id: 'sub_A' });
    // beendet bei Polar: bleibt foreign
    route({ 'GET /v1/subscriptions/sub_B': api({ status: 'canceled', ended_at: '2030-03-15T00:00:00Z' }) });
    expect(await send(late, 'b1')).toEqual({ ok: true, result: 'foreign' });
    // anderes Konto: foreign
    route({ 'GET /v1/subscriptions/sub_B': api({ status: 'active', customer: { id: 'c9', external_id: 'mallory' } }) });
    expect(await send(late, 'b2')).toEqual({ ok: true, result: 'foreign' });
    // aktiv bei Polar: übernimmt, Zeitstempel = jetzt
    route({ 'GET /v1/subscriptions/sub_B': api({ status: 'active' }) });
    const before = Date.now();
    expect(await send(late, 'b3')).toEqual({ ok: true, result: 'applied' });
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'sub_B', ended_at: null });
    expect(row()!.updated_at as number).toBeGreaterThanOrEqual(before);
  });

  it('Konfiguration: Checkout nur mit Token, Geheimnis und beiden Produkten; POLAR_SERVER muss production oder sandbox sein', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await billingInfo(t.db, env, 'alice')).toMatchObject({ checkoutAvailable: true });
    for (const miss of ['POLAR_WEBHOOK_SECRET', 'POLAR_PRODUCT_MONTHLY', 'POLAR_PRODUCT_YEARLY'] as const) {
      const f = mock(json({ url: 'u' }));
      const partial = { ...env, [miss]: undefined } as Env;
      expect(await billingInfo(t.db, partial, 'alice')).toMatchObject({ checkoutAvailable: false });
      expect(await status(billingCheckout(t.db, partial, user, { plan: 'monthly' }, 'http://x'))).toBe(501);
      expect(f).not.toHaveBeenCalled();
    }
    for (const server of ['prod', 'Production', '', undefined]) {
      const bad = { ...env, POLAR_SERVER: server } as Env;
      expect(await billingInfo(t.db, bad, 'alice')).toMatchObject({ provider: 'beta', checkoutAvailable: false });
      expect(await status(billingWebhook(t.db, 'polar', hook(subPayload('subscription.created'), 'e1'), bad))).toBe(404);
    }
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('Webhook mit unbekannter Produkt-ID: ignoriert, aber mit Warnung im Log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await send(subPayload('subscription.created', { product_id: 'prod-falsch' }), 'e1')).toEqual({ ok: true, ignored: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('prod-falsch'));
    warn.mockRestore();
  });

  it('Webhook über 1 MB: 413, schon über Content-Length und auch ohne', async () => {
    const big = 'x'.repeat(1_000_001);
    const ts = nowS();
    const headers = { 'webhook-id': 'big', 'webhook-timestamp': String(ts), 'webhook-signature': sign(RAW_KEY, 'big', ts, big) };
    expect(await status(billingWebhook(t.db, 'polar', new Request('http://x', { method: 'POST', body: big, headers: { ...headers, 'content-length': String(big.length) } }), env))).toBe(413);
    const stream = new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) });
    expect(await status(billingWebhook(t.db, 'polar', new Request('http://x', { method: 'POST', body: stream, headers, duplex: 'half' } as RequestInit), env))).toBe(413);
  });

  it('Checkout: 409, solange ein gekündigtes Abo noch läuft (Hinweis aufs Portal); nach Ablauf wieder möglich', async () => {
    const f = mock(json({ url: 'u' }));
    await send(subPayload('subscription.created'), 'e1');
    await send(subPayload('subscription.canceled', { cancel_at_period_end: true, modified_at: '2030-01-03T00:00:00Z' }), 'e2');
    const err = await billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x', Date.parse('2030-06-01T00:00:00Z')).then(() => null, (e: HttpError) => e);
    expect(err?.status).toBe(409);
    expect(err?.message).toContain('Kundenportal');
    expect(f).not.toHaveBeenCalled();
    expect((await billingCheckout(t.db, env, user, { plan: 'monthly' }, 'http://x', Date.parse('2031-06-01T00:00:00Z'))).url).toBe('u');
  });

  it('Abo-Wechsel: das Ende des alten Abos A stuft das neue Abo B nie herab (beide Reihenfolgen)', async () => {
    const A = { id: 'sub_A', modified_at: '2030-01-01T00:00:00Z' };
    const B = (over: Record<string, unknown> = {}) => ({ id: 'sub_B', ...over });
    const gone = { status: 'canceled', ended_at: '2030-04-01T00:00:00Z', modified_at: '2030-04-01T00:00:00Z', ...A };
    // 1. B ist schon eingetragen, dann kommt das (spätere) Ende von A.
    await send(subPayload('subscription.created', A), 'a1');
    await send(subPayload('subscription.created', B({ modified_at: '2030-03-01T00:00:00Z' })), 'b1');
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'sub_B' });
    expect(await send(subPayload('subscription.revoked', gone), 'a2')).toEqual({ ok: true, result: 'foreign' });
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'sub_B' });
    // Ereignis ist vermerkt: zweite Zustellung ist ein Duplikat.
    expect(await send(subPayload('subscription.revoked', gone), 'a2')).toEqual({ ok: true, result: 'duplicate' });
    // Auch ein „past_due“ oder ein Kündigungsvermerk für A ändert nichts.
    expect(await send(subPayload('subscription.past_due', { ...A, status: 'past_due', modified_at: '2030-05-01T00:00:00Z' }), 'a3')).toEqual({ ok: true, result: 'foreign' });
    expect(await send(subPayload('subscription.canceled', { ...A, cancel_at_period_end: true, modified_at: '2030-05-02T00:00:00Z' }), 'a4')).toEqual({ ok: true, result: 'foreign' });
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'sub_B', cancel_at_period_end: 0 });
  });

  it('Abo-Wechsel, Gegenrichtung: das Ende von A kommt vor dem Ereignis von B: ein älteres B-Ereignis übernimmt nicht, ein jüngeres schon', async () => {
    await send(subPayload('subscription.created', { id: 'sub_A', modified_at: '2030-01-01T00:00:00Z' }), 'a1');
    await send(subPayload('subscription.revoked', { id: 'sub_A', status: 'canceled', ended_at: '2030-04-01T00:00:00Z', modified_at: '2030-04-01T00:00:00Z' }), 'a2');
    expect(row()).toMatchObject({ status: 'ended', provider_subscription_id: 'sub_A' });
    // Ein Ereignis, das älter ist als das Ende von A, kann den Zugang nicht wiederherstellen (verspätet zugestellt): Polar meldet B als beendet.
    route({ 'GET /v1/subscriptions/sub_B': json(subPayload('x', { id: 'sub_B', status: 'canceled', ended_at: '2030-03-15T00:00:00Z' }).data) });
    expect(await send(subPayload('subscription.created', { id: 'sub_B', modified_at: '2030-03-01T00:00:00Z' }), 'b0')).toEqual({ ok: true, result: 'foreign' });
    expect(row()).toMatchObject({ status: 'ended', provider_subscription_id: 'sub_A' });
    expect(await send(subPayload('subscription.created', { id: 'sub_B', modified_at: '2030-04-02T00:00:00Z' }), 'b1')).toEqual({ ok: true, result: 'applied' });
    expect(row()).toMatchObject({ status: 'active', provider_subscription_id: 'sub_B', ended_at: null, updated_at: Date.parse('2030-04-02T00:00:00Z') });
    expect(await status(createSpace(t.db, 'alice'))).toBe(0);
    // Ein späteres Ende von B gilt wieder (die Zeile gehört jetzt B).
    await send(subPayload('subscription.revoked', { id: 'sub_B', status: 'canceled', ended_at: '2030-06-01T00:00:00Z', modified_at: '2030-06-01T00:00:00Z' }), 'b2');
    expect(row()).toMatchObject({ status: 'ended', provider_subscription_id: 'sub_B' });
  });
});
