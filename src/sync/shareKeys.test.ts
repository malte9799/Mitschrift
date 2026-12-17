import '@/test/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSecret, toBase64Url } from './crypto';
import { generateKeyPair } from './keys';
import { KeyChangedError, openShareKey, openShareKeyFrom, pinKey, sealShareKey, trustKey } from './shareKeys';

const SHARE = 'Share0000000000000000A';

describe('Herkunft des versiegelten Schlüssels', () => {
  it('mit MAC: der Empfänger prüft ihn gegen den öffentlichen Schlüssel des Besitzers', async () => {
    const owner = generateKeyPair();
    const anna = generateKeyPair();
    const key = generateSecret();
    const sealed = await sealShareKey(anna.publicKey, key, SHARE, 1, owner.privateKey);
    expect(await openShareKeyFrom(anna.privateKey, sealed, SHARE, 1, owner.publicKey)).toEqual({ key, authenticated: true });
    // auch ohne Prüfung lässt sich der Schlüssel noch öffnen (Rückwärtsverträglichkeit)
    expect(await openShareKey(anna.privateKey, sealed, SHARE, 1)).toBe(key);
  });

  it('von einem anderen Absender (Server, andere Person) gebaut: abgelehnt', async () => {
    const owner = generateKeyPair();
    const mallory = generateKeyPair();
    const anna = generateKeyPair();
    const forged = await sealShareKey(anna.publicKey, generateSecret(), SHARE, 1, mallory.privateKey);
    await expect(openShareKeyFrom(anna.privateKey, forged, SHARE, 1, owner.publicKey)).rejects.toThrow('nicht vom Besitzer');
  });

  it('MAC ist an Freigabe, Version, Empfänger und Inhalt gebunden', async () => {
    const owner = generateKeyPair();
    const anna = generateKeyPair();
    const ben = generateKeyPair();
    const sealed = await sealShareKey(anna.publicKey, generateSecret(), SHARE, 2, owner.privateKey);
    await expect(openShareKeyFrom(anna.privateKey, sealed, SHARE, 3, owner.publicKey)).rejects.toThrow();
    await expect(openShareKeyFrom(anna.privateKey, sealed, 'Share0000000000000000B', 2, owner.publicKey)).rejects.toThrow();
    await expect(openShareKeyFrom(ben.privateKey, sealed, SHARE, 2, owner.publicKey)).rejects.toThrow();
    // Das Versiegelte durch ein fremdes ersetzen, MAC behalten
    const other = await sealShareKey(anna.publicKey, generateSecret(), SHARE, 2);
    const mac = sealed.slice(other.length);
    await expect(openShareKeyFrom(anna.privateKey, other + mac, SHARE, 2, owner.publicKey)).rejects.toThrow();
  });

  it('ältere Einladung ohne MAC: öffnet, ist aber als nicht belegt markiert', async () => {
    const owner = generateKeyPair();
    const anna = generateKeyPair();
    const key = generateSecret();
    const legacy = await sealShareKey(anna.publicKey, key, SHARE, 1);
    expect(await openShareKeyFrom(anna.privateKey, legacy, SHARE, 1, owner.publicKey)).toEqual({ key, authenticated: false });
  });
});

describe('Öffentliche Schlüssel merken (Trust on first use)', () => {
  beforeEach(() => localStorage.clear());
  const k = () => toBase64Url(generateKeyPair().publicKey);

  it('erstes Sehen merkt, gleicher Schlüssel geht weiter, anderer: Fehler mit klarer Meldung', () => {
    const a = k();
    pinKey('invitee', 'anna@example.com', a);
    expect(() => pinKey('invitee', 'Anna@Example.com ', a)).not.toThrow();
    const b = k();
    let err: unknown;
    try {
      pinKey('invitee', 'anna@example.com', b);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(KeyChangedError);
    expect((err as KeyChangedError).message).toMatch(/^Der Schlüssel von anna@example.com hat sich geändert/);
    expect((err as KeyChangedError).publicKey).toBe(b);
  });

  it('bleibt nach einem Neuladen erhalten (localStorage); Besitzer- und Einladungs-Schlüssel getrennt', () => {
    const a = k();
    pinKey('invitee', 'x@example.com', a);
    expect(JSON.parse(localStorage.getItem('mitschrift:share-key-pins')!)).toEqual({ 'invitee:x@example.com': a });
    expect(() => pinKey('owner', 'x@example.com', k())).not.toThrow();
  });

  it('nach Bestätigung gilt der neue Schlüssel', () => {
    const a = k();
    const b = k();
    pinKey('invitee', 'anna@example.com', a);
    trustKey('invitee', 'anna@example.com', b);
    expect(() => pinKey('invitee', 'anna@example.com', b)).not.toThrow();
    expect(() => pinKey('invitee', 'anna@example.com', a)).toThrow(KeyChangedError);
  });

  it('ohne localStorage: gilt bis zum Neuladen', () => {
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('voll');
    });
    const a = k();
    pinKey('invitee', 'mem@example.com', a);
    expect(() => pinKey('invitee', 'mem@example.com', k())).toThrow(KeyChangedError);
    spy.mockRestore();
  });
});
