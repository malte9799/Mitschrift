import { describe, expect, it } from 'vitest';
import { fromBase64Url, toBase64Url, generateSecret } from './crypto';
import {
  formatRecoveryKey,
  generateKeyPair,
  generateRecoveryKey,
  inviteProof,
  openSealed,
  NONCE_BYTES,
  approverCommitment,
  extractRecoveryKey,
  offerJoinMac,
  unlockCheckCode,
  verifyApproverCommitment,
  verifyOfferJoinMac,
  pairingCode,
  unwrapAmkWithPasskey,
  wrapAmkWithPasskey,
  parseRecoveryKey,
  randomBytes,
  seal,
  unwrapAmk,
  unwrapPrivateKey,
  unwrapSpaceSecret,
  verifyInviteProof,
  wrapAmk,
  wrapPrivateKey,
  wrapSpaceSecret,
} from './keys';

const text = (s: string) => new TextEncoder().encode(s);

describe('Sealed Box', () => {
  it('Roundtrip: nur der Empfänger öffnet', async () => {
    const bob = generateKeyPair();
    const sealed = await seal(bob.publicKey, text('geheim'), 'x');
    expect(new TextDecoder().decode(await openSealed(bob.privateKey, sealed, 'x'))).toBe('geheim');
  });

  it('falscher Schlüssel, falscher Zweck und veränderte Daten scheitern', async () => {
    const bob = generateKeyPair();
    const eve = generateKeyPair();
    const sealed = await seal(bob.publicKey, text('geheim'), 'x');
    await expect(openSealed(eve.privateKey, sealed, 'x')).rejects.toThrow();
    await expect(openSealed(bob.privateKey, sealed, 'anderer-zweck')).rejects.toThrow();
    sealed[sealed.length - 1] ^= 1;
    await expect(openSealed(bob.privateKey, sealed, 'x')).rejects.toThrow();
  });

  it('zwei Versiegelungen derselben Daten unterscheiden sich', async () => {
    const bob = generateKeyPair();
    expect(await seal(bob.publicKey, text('a'), 'x')).not.toEqual(await seal(bob.publicKey, text('a'), 'x'));
  });
});

describe('Bereichs-Geheimnis für Mitglieder', () => {
  it('Roundtrip, gebunden an Bereich und Version', async () => {
    const bob = generateKeyPair();
    const secret = generateSecret();
    const w = await wrapSpaceSecret(bob.publicKey, secret, 'space-1', 2);
    expect(await unwrapSpaceSecret(bob.privateKey, w, 'space-1', 2)).toBe(secret);
    // Der Server kann Zeilen nicht vertauschen: andere Version oder anderer Bereich scheitern.
    await expect(unwrapSpaceSecret(bob.privateKey, w, 'space-1', 1)).rejects.toThrow();
    await expect(unwrapSpaceSecret(bob.privateKey, w, 'space-2', 2)).rejects.toThrow();
    await expect(unwrapSpaceSecret(generateKeyPair().privateKey, w, 'space-1', 2)).rejects.toThrow();
  });
});

describe('Wiederherstellungsschlüssel', () => {
  it('Format: 13 Vierergruppen Base32, Parsen ist tolerant und exakt', () => {
    const bytes = generateRecoveryKey();
    const text = formatRecoveryKey(bytes);
    expect(text).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
    expect(parseRecoveryKey(text)).toEqual(bytes);
    expect(parseRecoveryKey(text.toLowerCase().replace(/-/g, ' '))).toEqual(bytes);
    expect(parseRecoveryKey(text.slice(0, -1))).toBeNull();
    expect(parseRecoveryKey('!'.repeat(52))).toBeNull();
  });

  it('Konto-Schlüssel verpacken und entpacken; falscher oder neuer Schlüssel scheitert', async () => {
    const amk = randomBytes(32);
    const recovery = generateRecoveryKey();
    const wrapped = await wrapAmk(amk, recovery, 'u1');
    expect(await unwrapAmk(wrapped, recovery, 'u1')).toEqual(amk);
    await expect(unwrapAmk(wrapped, generateRecoveryKey(), 'u1')).rejects.toThrow();
    await expect(unwrapAmk(wrapped, recovery, 'u2')).rejects.toThrow();
    // Neu erzeugen: der alte Schlüssel öffnet die neue Verpackung nicht mehr.
    const fresh = generateRecoveryKey();
    const rewrapped = await wrapAmk(amk, fresh, 'u1');
    await expect(unwrapAmk(rewrapped, recovery, 'u1')).rejects.toThrow();
    expect(await unwrapAmk(rewrapped, fresh, 'u1')).toEqual(amk);
  });

  it('privater Schlüssel nur mit dem Konto-Schlüssel lesbar', async () => {
    const amk = randomBytes(32);
    const kp = generateKeyPair();
    const w = await wrapPrivateKey(amk, kp.privateKey, 'u1');
    expect(await unwrapPrivateKey(amk, w, 'u1')).toEqual(kp.privateKey);
    await expect(unwrapPrivateKey(randomBytes(32), w, 'u1')).rejects.toThrow();
  });
});

describe('Einladungs-Nachweis', () => {
  it('stimmt für den echten Schlüssel, ein vom Server untergeschobener fällt durch', async () => {
    const inviteSecret = randomBytes(32);
    const invitee = generateKeyPair();
    const server = generateKeyPair(); // der Server will seinen eigenen Schlüssel einschmuggeln
    const proof = await inviteProof(inviteSecret, invitee.publicKey);
    expect(await verifyInviteProof(inviteSecret, invitee.publicKey, proof)).toBe(true);
    expect(await verifyInviteProof(inviteSecret, server.publicKey, proof)).toBe(false);
    // Der Server kennt das Einladungs-Geheimnis nicht, kann also auch keinen eigenen Nachweis bilden.
    const forged = await inviteProof(randomBytes(32), server.publicKey);
    expect(await verifyInviteProof(inviteSecret, server.publicKey, forged)).toBe(false);
    expect(await verifyInviteProof(inviteSecret, invitee.publicKey, 'kaputt!')).toBe(false);
  });
});

describe('Kopplung', () => {
  it('Abgleichscode ist auf beiden Seiten gleich, zweistellig und hängt von beiden Schlüsseln ab', async () => {
    const a = generateKeyPair().publicKey;
    const b = generateKeyPair().publicKey;
    const code = await pairingCode(a, b);
    expect(code).toMatch(/^\d{3} \d{3}$/);
    expect(await pairingCode(b, a)).toBe(code);
    const codes = new Set<string>();
    for (let i = 0; i < 30; i++) codes.add(await pairingCode(a, generateKeyPair().publicKey));
    expect(codes.size).toBeGreaterThan(25);
    // Ein anderer Schlüssel auf einer Seite ändert den Code (ein untergeschobener Schlüssel fällt auf).
    expect(await pairingCode(a, generateKeyPair().publicKey)).not.toBe(code);
  });

  it('Base64url-Helfer bleiben verlustfrei für 32 Byte', () => {
    const b = randomBytes(32);
    expect(fromBase64Url(toBase64Url(b))).toEqual(b);
  });
});

describe('Passkey-Verpackung (PRF)', () => {
  const amk = randomBytes(32);
  const prf = randomBytes(32);

  it('Konto-Schlüssel lässt sich mit derselben PRF-Ausgabe wieder öffnen', async () => {
    const w = await wrapAmkWithPasskey(amk, prf, 'u1', 'cred1');
    expect(await unwrapAmkWithPasskey(w, prf, 'u1', 'cred1')).toEqual(amk);
  });

  it('falsche PRF-Ausgabe, anderer Passkey oder anderes Konto: Fehler', async () => {
    const w = await wrapAmkWithPasskey(amk, prf, 'u1', 'cred1');
    await expect(unwrapAmkWithPasskey(w, randomBytes(32), 'u1', 'cred1')).rejects.toThrow();
    await expect(unwrapAmkWithPasskey(w, prf, 'u1', 'cred2')).rejects.toThrow();
    await expect(unwrapAmkWithPasskey(w, prf, 'u2', 'cred1')).rejects.toThrow();
  });
});

describe('Wiederherstellungsschlüssel aus Textdatei', () => {
  it('findet den Schlüssel in der gesicherten Datei', () => {
    const key = formatRecoveryKey(randomBytes(32));
    const file = `Mitschrift – Wiederherstellungsschlüssel\n\n${key}\n\nBewahre ihn sicher auf.\n`;
    expect(extractRecoveryKey(file)).toBe(key);
    expect(parseRecoveryKey(extractRecoveryKey(file)!)).toEqual(parseRecoveryKey(key));
  });

  it('ohne Schlüssel: null', () => {
    expect(extractRecoveryKey('nur ein Text ABCD-EFGH')).toBeNull();
  });
});

describe('Freigabe-Anfrage: Commit-Reveal', () => {
  const setupHonest = () => {
    const N = generateKeyPair();
    const A = generateKeyPair();
    const nonceA = randomBytes(NONCE_BYTES);
    const nonceN = randomBytes(NONCE_BYTES);
    return { N, A, nonceA, nonceN };
  };

  it('ehrlicher Ablauf: Verpflichtung stimmt, beide Seiten bilden denselben sechsstelligen Code', async () => {
    const { N, A, nonceA, nonceN } = setupHonest();
    const commit = await approverCommitment(A.publicKey, N.publicKey, nonceA);
    expect(await verifyApproverCommitment(commit, A.publicKey, N.publicKey, nonceA)).toBe(true);
    const codeN = await unlockCheckCode(N.publicKey, A.publicKey, nonceA, nonceN);
    const codeA = await unlockCheckCode(N.publicKey, A.publicKey, nonceA, nonceN);
    expect(codeN).toMatch(/^\d{3} \d{3}$/);
    expect(codeA).toBe(codeN);
  });

  it('untergeschobener Schlüssel: A hat die Verpflichtung mit dem Schlüssel des Mittelsmanns gebildet, N prüft mit dem eigenen – Abbruch', async () => {
    const { N, A, nonceA } = setupHonest();
    const S = generateKeyPair();
    const commitForS = await approverCommitment(A.publicKey, S.publicKey, nonceA);
    expect(await verifyApproverCommitment(commitForS, A.publicKey, N.publicKey, nonceA)).toBe(false);
    // Ebenso: Der Mittelsmann reicht N einen eigenen Schlüssel statt A's.
    const commit = await approverCommitment(A.publicKey, N.publicKey, nonceA);
    expect(await verifyApproverCommitment(commit, S.publicKey, N.publicKey, nonceA)).toBe(false);
  });

  it('untergeschobener Zufallswert beim Aufdecken oder verfälschte Verpflichtung: Prüfung schlägt fehl', async () => {
    const { N, A, nonceA } = setupHonest();
    const commit = await approverCommitment(A.publicKey, N.publicKey, nonceA);
    expect(await verifyApproverCommitment(commit, A.publicKey, N.publicKey, randomBytes(NONCE_BYTES))).toBe(false);
    const bent = commit.slice();
    bent[0] ^= 1;
    expect(await verifyApproverCommitment(bent, A.publicKey, N.publicKey, nonceA)).toBe(false);
    expect(await verifyApproverCommitment(new Uint8Array(5), A.publicKey, N.publicKey, nonceA)).toBe(false);
  });

  it('ein untergeschobener Schlüssel oder Zufallswert auf einer Seite ergibt einen anderen Code', async () => {
    const { N, A, nonceA, nonceN } = setupHonest();
    const code = await unlockCheckCode(N.publicKey, A.publicKey, nonceA, nonceN);
    expect(await unlockCheckCode(generateKeyPair().publicKey, A.publicKey, nonceA, nonceN)).not.toBe(code);
    expect(await unlockCheckCode(N.publicKey, generateKeyPair().publicKey, nonceA, nonceN)).not.toBe(code);
    expect(await unlockCheckCode(N.publicKey, A.publicKey, randomBytes(NONCE_BYTES), nonceN)).not.toBe(code);
    expect(await unlockCheckCode(N.publicKey, A.publicKey, nonceA, randomBytes(NONCE_BYTES))).not.toBe(code);
  });

  it('Rollen sind fest: vertauschte Schlüssel ergeben einen anderen Code, falsche Längen werden abgelehnt', async () => {
    const { N, A, nonceA, nonceN } = setupHonest();
    expect(await unlockCheckCode(A.publicKey, N.publicKey, nonceA, nonceN)).not.toBe(await unlockCheckCode(N.publicKey, A.publicKey, nonceA, nonceN));
    await expect(unlockCheckCode(N.publicKey, A.publicKey, new Uint8Array(3), nonceN)).rejects.toThrow();
    await expect(approverCommitment(new Uint8Array(31), N.publicKey, nonceA)).rejects.toThrow();
  });

  it('Der Code deckt den Fall „Mittelsmann ändert beide Seiten“ nur mit Zufallstreffer ab: 200 Versuche mit festgelegter Verpflichtung treffen praktisch nie', async () => {
    const { N, A, nonceA, nonceN } = setupHonest();
    const target = await unlockCheckCode(N.publicKey, A.publicKey, nonceA, nonceN);
    let hits = 0;
    for (let i = 0; i < 200; i++) if ((await unlockCheckCode(N.publicKey, A.publicKey, nonceA, randomBytes(NONCE_BYTES))) === target) hits++;
    expect(hits).toBeLessThan(3); // erwartet ≈ 0,0002
  });
});

describe('QR-Angebot: Nachweis mit dem Geheimnis aus dem QR-Code', () => {
  const secret = randomBytes(32);

  it('gültiger Nachweis wird akzeptiert', async () => {
    const pkN = generateKeyPair().publicKey;
    const mac = await offerJoinMac(secret, 'offer-1234567890abcd', pkN);
    expect(await verifyOfferJoinMac(secret, 'offer-1234567890abcd', pkN, mac)).toBe(true);
  });

  it('gefälschter Nachweis: anderer Schlüssel, anderes Angebot, falsches Geheimnis, Müll', async () => {
    const pkN = generateKeyPair().publicKey;
    const mac = await offerJoinMac(secret, 'offer-1234567890abcd', pkN);
    expect(await verifyOfferJoinMac(secret, 'offer-1234567890abcd', generateKeyPair().publicKey, mac)).toBe(false); // Server schiebt Schlüssel unter
    expect(await verifyOfferJoinMac(secret, 'offer-other-1234567890', pkN, mac)).toBe(false);
    expect(await verifyOfferJoinMac(randomBytes(32), 'offer-1234567890abcd', pkN, mac)).toBe(false);
    expect(await verifyOfferJoinMac(secret, 'offer-1234567890abcd', pkN, 'nicht-base64!')).toBe(false);
    expect(await verifyOfferJoinMac(secret, 'offer-1234567890abcd', pkN, toBase64Url(randomBytes(32)))).toBe(false);
  });
});
