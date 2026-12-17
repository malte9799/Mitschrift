import { describe, expect, it } from 'vitest';
import { sharePage } from '../src/sharePage';

describe('Freigabe-Seite /s/<id>', () => {
  it('liefert die App-Seite mit Status 200 und ohne Referrer', async () => {
    const asked: string[] = [];
    const fake = (async (u: string) => {
      asked.push(u);
      return new Response('<!doctype html><title>Mitschrift</title>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }) as unknown as typeof fetch;
    const res = await sharePage(new URL('https://notes.maltee.dev/s/abc123'), fake);
    expect(res.status).toBe(200);
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('Content-Type')).toContain('text/html');
    expect(await res.text()).toContain('<title>Mitschrift</title>');
    // Holt immer die Startseite, nie die Freigabe-Adresse selbst (sonst Schleife über die Worker-Route).
    expect(asked).toEqual(['https://notes.maltee.dev/index.html']);
  });

  it('meldet 502, wenn die App-Seite nicht erreichbar ist', async () => {
    const fake = (async () => new Response('weg', { status: 404 })) as unknown as typeof fetch;
    expect((await sharePage(new URL('https://notes.maltee.dev/s/x'), fake)).status).toBe(502);
  });
});
