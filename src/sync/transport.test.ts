import { describe, expect, it } from 'vitest';
import { PROD_ORIGIN, apiBase, linkOrigin } from './transport';

const loc = { protocol: 'https:', host: 'notes.maltee.dev', origin: 'https://notes.maltee.dev' };

describe('apiBase', () => {
  it('Browser: dieselbe Domain, WebSocket passend zum Protokoll', () => {
    expect(apiBase(false, loc, { DEV: false })).toEqual({ http: '', ws: 'wss://notes.maltee.dev' });
    expect(apiBase(false, { protocol: 'http:', host: 'localhost:5190' }, { DEV: true })).toEqual({ http: '', ws: 'ws://localhost:5190' });
  });

  it('App, Produktion: feste Adresse, egal was in VITE_SYNC_API steht', () => {
    expect(apiBase(true, loc, { DEV: false, VITE_SYNC_API: 'http://localhost:8787' })).toEqual({ http: PROD_ORIGIN, ws: 'wss://notes.maltee.dev' });
  });

  it('App, Entwicklung: lokaler Worker, nie die Produktion', () => {
    expect(apiBase(true, loc, { DEV: true })).toEqual({ http: 'http://localhost:8787', ws: 'ws://localhost:8787' });
    expect(apiBase(true, loc, { DEV: true, VITE_SYNC_API: 'http://127.0.0.1:9000/' })).toEqual({ http: 'http://127.0.0.1:9000', ws: 'ws://127.0.0.1:9000' });
  });
});

describe('linkOrigin', () => {
  it('App: immer die Produktion, nie tauri://', () => {
    expect(linkOrigin(true, { origin: 'tauri://localhost' })).toBe('https://notes.maltee.dev');
  });
  it('Browser: der eigene Ursprung', () => {
    expect(linkOrigin(false, { origin: 'http://localhost:5190' })).toBe('http://localhost:5190');
  });
});
