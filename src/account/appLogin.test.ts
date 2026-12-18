import { describe, expect, it } from 'vitest';
import { appLoginUrl, challengeOf, codeFromLink, makeVerifier, pasteCode, webOrigin } from './appLoginCore';

const R = 'AbCdEfGhIjKlMnOpQrStUv';
const CODE = 'c'.repeat(43);

describe('App-Anmeldung (App-Seite)', () => {
  it('Verifier: 43 Zeichen base64url, jedes Mal anders; Prüfwert ist dessen SHA-256 (RFC 7636-Beispiel)', async () => {
    const v = makeVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(makeVerifier()).not.toBe(v);
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('Deep Link: nur passende Anfrage, Schema und Host', () => {
    expect(codeFromLink(`mitschrift://auth?r=${R}&code=${CODE}`, R)).toBe(CODE);
    expect(codeFromLink(`mitschrift-beta://auth?r=${R}&code=${CODE}`, R)).toBe(CODE);
    expect(codeFromLink(`mitschrift://auth?r=${R}&code=${CODE}`, 'ZyXwVuTsRqPoNmLkJiHgFe')).toBeNull();
    expect(codeFromLink(`https://evil.example/auth?r=${R}&code=${CODE}`, R)).toBeNull();
    expect(codeFromLink(`mitschrift://anders?r=${R}&code=${CODE}`, R)).toBeNull();
    expect(codeFromLink(`mitschrift://auth?r=${R}&code=kurz`, R)).toBeNull();
    expect(codeFromLink(`mitschrift://auth?r=${R}`, R)).toBeNull();
    expect(codeFromLink('müll', R)).toBeNull();
  });

  it('Einfügen: Link oder nur der Code', () => {
    expect(pasteCode(`  ${CODE}\n`, R)).toBe(CODE);
    expect(pasteCode(`mitschrift://auth?r=${R}&code=${CODE}`, R)).toBe(CODE);
    expect(pasteCode('zu kurz', R)).toBeNull();
    expect(pasteCode(`mitschrift://auth?r=ZyXwVuTsRqPoNmLkJiHgFe&code=${CODE}`, R)).toBeNull();
  });

  it('Adresse der Seite: Produktion fest, in der Entwicklung lokal', () => {
    expect(webOrigin({})).toBe('https://notes.maltee.dev');
    expect(webOrigin({ DEV: true })).toBe('http://localhost:5190');
    expect(webOrigin({ DEV: true, VITE_WEB_ORIGIN: 'http://localhost:5191/' })).toBe('http://localhost:5191');
    expect(appLoginUrl(R, 'mitschrift', 'https://x.test')).toBe(`https://x.test/app-login?r=${R}`);
    expect(appLoginUrl(R, 'mitschrift-beta', 'https://x.test')).toBe(`https://x.test/app-login?r=${R}&s=mitschrift-beta`);
  });
});
