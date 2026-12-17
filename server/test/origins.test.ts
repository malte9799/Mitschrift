import { describe, expect, it } from 'vitest';
import { originAllowed } from '../src/auth';

describe('originAllowed', () => {
  const dev = { ALLOW_LOCAL_ORIGINS: '1' };
  const prod = {};

  it('Produktion: nur die App selbst und Tauri', () => {
    expect(originAllowed('https://notes.maltee.dev', prod)).toBe(true);
    expect(originAllowed('tauri://localhost', prod)).toBe(true);
    expect(originAllowed('http://localhost:5190', prod)).toBe(false);
    expect(originAllowed('http://geraet2.localhost:5191', prod)).toBe(false);
  });

  it('Entwicklung: localhost, 127.0.0.1 und *.localhost mit Port', () => {
    expect(originAllowed('http://localhost:5191', dev)).toBe(true);
    expect(originAllowed('http://127.0.0.1:5191', dev)).toBe(true);
    expect(originAllowed('http://geraet2.localhost:5191', dev)).toBe(true);
  });

  it('Entwicklung: Tauri-Ursprünge der App (tauri dev auf :1420, gebaute App)', () => {
    for (const o of ['tauri://localhost', 'http://tauri.localhost', 'http://localhost:1420']) expect(originAllowed(o, dev)).toBe(true);
    expect(originAllowed('http://localhost:1420', prod)).toBe(false);
  });

  it('Entwicklung: keine fremden Hosts, die nur so aussehen', () => {
    expect(originAllowed('http://localhost.evil.com:5191', dev)).toBe(false);
    expect(originAllowed('http://evil.com/.localhost:5191', dev)).toBe(false);
    expect(originAllowed('http://a.b.localhost:5191', dev)).toBe(false);
    expect(originAllowed('http://geraet2.localhost', dev)).toBe(false);
  });
});
