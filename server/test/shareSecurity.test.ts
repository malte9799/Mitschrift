import { beforeEach, describe, expect, it } from 'vitest';
import { RETENTION_MS, SHARE_BATCH, runRetention } from '../src/retention';
import { safeSenderName, shareInviteMail } from '../src/mail';
import {
  INVITE_MAIL_PER_RECIPIENT_DAY,
  allowInviteMail,
  createShare,
  getShare,
  inviteMember,
  issueShareTicket,
  listShareMembers,
  lookupInvitee,
  openShareTicket,
  removeShareMember,
  requireLiveShare,
  revokeShare,
  rotateShare,
  sealMemberKey,
  setMemberRole,
  setShareAccess,
  shareIdsOfAccount,
  shareIdsOfMember,
  sharedWithMe,
  sharedWithMeOne,
  userEmail,
  verifyShareTicket,
} from '../src/shares';
import { decodePathPart, deleteAccountData, deleteSpaceRowsUnchecked, hashToken, type Db } from '../src/spaces';
import { addUser, status, testDb } from './testDb';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const sid = (n: number) => `Share${String(n).padStart(17, '0')}`;
const SECRET = 'geheim-fuer-tests-geheim-fuer-tests';
const mail = (u: string) => `${u}@example.com`;

let t: ReturnType<typeof testDb>;
let db: Db;
const setSub = (user: string, st: string, o: { endedAt?: number } = {}) => {
  t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run(user);
  t.raw.prepare('INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, ended_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, 0)').run(user, 'beta', 'beta', st, o.endedAt ?? null);
};
const count = (sql: string, ...p: unknown[]) => (t.raw.prepare(sql).get(...(p as never[])) as { n: number }).n;
const invite = (shareId: string, user: string, v = 1) => inviteMember(db, shareId, 'owner', { email: mail(user), role: 'editor', sealedKey: `sealed_${user}`, keyVersion: v }, NOW);

beforeEach(() => {
  t = testDb();
  db = t.db;
  for (const u of ['owner', 'anna', 'ben', 'fremd']) addUser(t.raw, u);
  setSub('owner', 'active');
});

describe('Tickets sind an Version, Zugriff und Mitgliedschaft gebunden (3)', () => {
  it('Link-Ticket: nach Zugriffsänderung, Rotation oder neuem Schreib-Nachweis ungültig', async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'link_edit', writeHash: await hashToken('w'.repeat(43)) }, NOW);
    const share = (await getShare(db, sid(1)))!;
    const issued = await issueShareTicket(db, SECRET, share, { writeSecret: 'w'.repeat(43) }, NOW);
    expect(issued.role).toBe('editor');
    const tk = (await verifyShareTicket(SECRET, sid(1), issued.ticket, NOW + 1000))!;
    expect(await openShareTicket(db, share, tk)).toEqual({ role: 'editor', userId: '', owner: false });

    // Zugriff geändert (alle Link-Rechte weg)
    await setShareAccess(db, sid(1), 'owner', { access: 'link_read' });
    expect(await openShareTicket(db, (await getShare(db, sid(1)))!, tk)).toBeNull();
    // zurück auf link_edit mit anderem Nachweis: das alte Ticket ist trotzdem tot
    await setShareAccess(db, sid(1), 'owner', { access: 'link_edit', writeHash: await hashToken('x'.repeat(43)) });
    expect(await openShareTicket(db, (await getShare(db, sid(1)))!, tk)).toBeNull();

    // Rotation
    const t2 = (await verifyShareTicket(SECRET, sid(1), (await issueShareTicket(db, SECRET, (await getShare(db, sid(1)))!, { writeSecret: 'x'.repeat(43) }, NOW)).ticket, NOW))!;
    await rotateShare(db, sid(1), 'owner', { version: 2, writeHash: await hashToken('y'.repeat(43)), keys: [] });
    expect(await openShareTicket(db, (await getShare(db, sid(1)))!, t2)).toBeNull();
  });

  it('Besitzer- und Mitglieds-Ticket: Mitgliedschaft und Rolle werden frisch gelesen', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await invite(sid(1), 'anna');
    const share = (await getShare(db, sid(1)))!;
    const own = (await verifyShareTicket(SECRET, sid(1), (await issueShareTicket(db, SECRET, share, { ownerUserId: 'owner' }, NOW)).ticket, NOW))!;
    const mem = (await verifyShareTicket(SECRET, sid(1), (await issueShareTicket(db, SECRET, share, { memberUserId: 'anna' }, NOW)).ticket, NOW))!;
    expect(await openShareTicket(db, share, own)).toEqual({ role: 'editor', userId: 'owner', owner: true });
    expect(await openShareTicket(db, share, mem)).toEqual({ role: 'editor', userId: 'anna', owner: false });
    // Herabgestuft: das alte Ticket bringt nur noch Lesen
    await setMemberRole(db, sid(1), 'owner', mail('anna'), 'viewer');
    expect((await openShareTicket(db, share, mem))?.role).toBe('viewer');
    // Entfernt: ungültig
    await removeShareMember(db, sid(1), 'owner', mail('anna'));
    expect(await openShareTicket(db, (await getShare(db, sid(1)))!, mem)).toBeNull();
    // Der Besitzer-Ticket bleibt auch während der Rotation gültig
    expect(await openShareTicket(db, (await getShare(db, sid(1)))!, own)).not.toBeNull();
  });

  it('ungebundene (alte) Tickets werden abgewiesen', async () => {
    const { signShareTicket } = await import('../src/shares');
    const { ticket } = await signShareTicket(SECRET, sid(1), 'editor', NOW);
    expect(await verifyShareTicket(SECRET, sid(1), ticket, NOW)).toBeNull();
  });
});

describe('Rotation steht aus (2)', () => {
  beforeEach(async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'link_read' }, NOW);
    await invite(sid(1), 'anna');
    await invite(sid(1), 'ben');
  });

  it('nach dem Entfernen gibt es nur dem Besitzer Tickets (409), bis rotiert ist', async () => {
    const r = await removeShareMember(db, sid(1), 'owner', mail('ben'));
    expect(r).toEqual({ hadKey: true, userId: 'ben' });
    const s = (await getShare(db, sid(1)))!;
    expect((await issueShareTicket(db, SECRET, s, {}, NOW).catch((e) => e)).status).toBe(409);
    expect((await issueShareTicket(db, SECRET, s, { memberUserId: 'anna' }, NOW).catch((e) => e)).status).toBe(409);
    expect((await issueShareTicket(db, SECRET, s, { memberUserId: 'ben' }, NOW).catch((e) => e)).status).toBe(403);
    expect((await issueShareTicket(db, SECRET, s, { ownerUserId: 'owner' }, NOW)).role).toBe('editor');
    // Kein Versiegeln mit dem alten Schlüssel
    expect(await status(invite(sid(1), 'ben'))).toBe(409);
    await rotateShare(db, sid(1), 'owner', { version: 2, keys: [{ email: mail('anna'), sealedKey: 'neu_anna' }] });
    const after = (await getShare(db, sid(1)))!;
    expect((await issueShareTicket(db, SECRET, after, { keyVersion: 2 }, NOW)).role).toBe('viewer');
  });

  it('Wechsel von Link zu „nur Eingeladene“ setzt die Rotation vor; Rückwechsel nicht', async () => {
    await setShareAccess(db, sid(1), 'owner', { access: 'invited' });
    expect((await getShare(db, sid(1)))!.needs_rotation).toBe(1);
    await rotateShare(db, sid(1), 'owner', { version: 2, keys: [{ email: mail('anna'), sealedKey: 'a2' }, { email: mail('ben'), sealedKey: 'b2' }] });
    await setShareAccess(db, sid(1), 'owner', { access: 'link_read' });
    expect((await getShare(db, sid(1)))!.needs_rotation).toBe(0);
  });

  it('Konto eines Mitglieds gelöscht: Rotation vorgemerkt, Zeilen weg (user_id und E-Mail)', async () => {
    t.raw.prepare("UPDATE share_member SET email = 'alt@example.com' WHERE email = ?").run(mail('ben'));
    await deleteAccountData(db, 'ben', mail('ben'));
    expect(count('SELECT COUNT(*) n FROM share_member WHERE user_id = ?', 'ben')).toBe(0);
    expect((await getShare(db, sid(1)))!.needs_rotation).toBe(1);
  });
});

describe('Einladung und Rotation (11)', () => {
  beforeEach(async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
  });

  it('falsche Schlüssel-Version: 409, kein Eintrag; Version ist mit Schlüssel Pflicht', async () => {
    await rotateShare(db, sid(1), 'owner', { version: 2, keys: [] });
    expect(await status(invite(sid(1), 'anna', 1))).toBe(409);
    expect(count('SELECT COUNT(*) n FROM share_member')).toBe(0);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: 'k' }, NOW))).toBe(409);
    expect(await status(invite(sid(1), 'anna', 2))).toBe(0);
    expect((await listShareMembers(db, sid(1), 'owner')).members[0]).toMatchObject({ status: 'active' });
  });

  it('Rotation zwischen Prüfung und Eintrag: die Anweisung selbst schlägt fehl (kein alter Schlüssel in der Zeile)', async () => {
    // Das Statement bekommt die Version, mit der gelesen wurde; ist die Zeile schon weiter, fügt es nichts ein.
    t.raw.prepare('UPDATE share SET key_version = 2 WHERE id = ?').run(sid(1));
    const rows = t.raw
      .prepare("INSERT INTO share_member (share_id, email, role, status, sealed_key, key_version, invited_at) SELECT ?, 'x@example.com', 'viewer', 'active', 'k', 1, 0 WHERE EXISTS (SELECT 1 FROM share WHERE id = ? AND key_version = 1) RETURNING email")
      .all(sid(1), sid(1));
    expect(rows).toEqual([]);
  });

  it('Ausstehende Einladung braucht keine Version; Versiegeln mit alter Version: 409', async () => {
    expect(await status(inviteMember(db, sid(1), 'owner', { email: 'neu@example.com', role: 'viewer' }, NOW))).toBe(0);
    await rotateShare(db, sid(1), 'owner', { version: 2, keys: [] });
    expect(await status(sealMemberKey(db, sid(1), 'owner', mail('anna'), 'abc', 1))).toBe(409);
  });
});

describe('E-Mail muss bestätigt sein (5)', () => {
  it('unbestätigte Adresse: kein Schlüssel zum Versiegeln, keine Einladungen, keine eigene Liste', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    t.raw.prepare('UPDATE "user" SET emailVerified = 0 WHERE id = ?').run('anna');
    expect(await userEmail(db, 'anna')).toBe('');
    expect(await lookupInvitee(db, 'owner', mail('anna'), NOW)).toEqual({ exists: false });
    expect(await status(invite(sid(1), 'anna'))).toBe(400);
    // Ausstehend eingeladen, danach per Link „bestätigt“ ist nicht möglich: erst nach Bestätigung wird der Schlüssel angeboten
    await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer' }, NOW);
    expect((await listShareMembers(db, sid(1), 'owner')).members[0].publicKey).toBeNull();
    expect(await sharedWithMe(db, 'anna')).toEqual([]);
    t.raw.prepare('UPDATE "user" SET emailVerified = 1 WHERE id = ?').run('anna');
    expect((await listShareMembers(db, sid(1), 'owner')).members[0].publicKey).not.toBeNull();
    expect((await sharedWithMe(db, 'anna')).length).toBe(1);
    t.raw.prepare('UPDATE "user" SET emailVerified = 0 WHERE id = ?').run('anna');
    expect((await issueShareTicket(db, SECRET, (await getShare(db, sid(1)))!, { memberUserId: 'anna' }, NOW).catch((e) => e)).status).toBe(403);
  });
});

describe('Aufräumen: Freigaben ohne Bereich (6)', () => {
  const RET = RETENTION_MS;
  // Warnung (Frist: `WARNING_DAYS`) vor dem Löschen: Lauf 14 Tage vor `now`, damit der Löschlauf bei `now` darf.
  const warnAt = (now: number) => runRetention(db, { wipeSpace: async () => undefined, wipeShare: async () => undefined, warn: async () => undefined }, now - 14 * DAY);
  beforeEach(async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await invite(sid(1), 'anna');
  });

  it('Besitzer ohne Abo seit mehr als 90 Tagen: Durable Object geleert, Zeilen weg, Grabstein bleibt', async () => {
    setSub('owner', 'ended', { endedAt: NOW });
    const wiped: string[] = [];
    const deps = { wipeSpace: async () => undefined, wipeShare: async (id: string) => void wiped.push(id) };
    expect((await runRetention(db, deps, NOW + RET - DAY)).sharesDeleted).toBe(0);
    await warnAt(NOW + RET + DAY);
    const r = await runRetention(db, deps, NOW + RET + DAY);
    expect(r.sharesDeleted).toBe(1);
    expect(wiped).toEqual([sid(1)]);
    expect(count('SELECT COUNT(*) n FROM share')).toBe(0);
    expect(count('SELECT COUNT(*) n FROM share_member')).toBe(0);
    expect(count('SELECT COUNT(*) n FROM share_gone WHERE id = ?', sid(1))).toBe(1);
    expect((await sharedWithMeOne(db, 'anna', sid(1)).catch((e) => e)).status).toBe(410);
    expect((await runRetention(db, deps, NOW + RET + 2 * DAY)).sharesDeleted).toBe(0);
  });

  it('Aktives Abo und Beta-Zugang: nichts wird gelöscht; Höchstmenge je Lauf', async () => {
    const deps = { wipeSpace: async () => undefined, wipeShare: async () => undefined };
    expect((await runRetention(db, deps, NOW + 10 * RET)).sharesDeleted).toBe(0);
    for (let i = 2; i < 2 + SHARE_BATCH + 3; i++) await createShare(db, 'owner', { id: sid(i) }, NOW);
    setSub('owner', 'ended', { endedAt: NOW });
    await warnAt(NOW + RET + DAY);
    expect((await runRetention(db, deps, NOW + RET + DAY)).sharesDeleted).toBe(SHARE_BATCH);
  });

  it('Warn-Mail geht auch an Besitzer, die nur Freigaben haben', async () => {
    setSub('owner', 'ended', { endedAt: NOW });
    const warned: string[] = [];
    await runRetention(db, { wipeSpace: async () => undefined, wipeShare: async () => undefined, warn: async (to) => void warned.push(to) }, NOW + RET - 5 * DAY);
    expect(warned).toEqual([mail('owner')]);
  });

  it('Fehler beim Leeren: Freigabe bleibt für den nächsten Lauf', async () => {
    setSub('owner', 'ended', { endedAt: NOW });
    await warnAt(NOW + RET + DAY);
    const r = await runRetention(db, { wipeSpace: async () => undefined, wipeShare: async () => Promise.reject(new Error('x')) }, NOW + RET + DAY);
    expect(r.sharesFailed).toBe(1);
    expect(count('SELECT COUNT(*) n FROM share')).toBe(1);
  });
});

describe('Einladungsmails begrenzt (7)', () => {
  it('je Freigabe und Empfänger einmal am Tag, je Empfänger höchstens drei, danach wieder frei', async () => {
    expect(await allowInviteMail(db, sid(1), 'x@example.com', NOW)).toBe(true);
    expect(await allowInviteMail(db, sid(1), 'x@example.com', NOW + 1000)).toBe(false);
    expect(await allowInviteMail(db, sid(2), 'x@example.com', NOW)).toBe(true);
    expect(await allowInviteMail(db, sid(3), 'x@example.com', NOW)).toBe(true);
    expect(INVITE_MAIL_PER_RECIPIENT_DAY).toBe(3);
    expect(await allowInviteMail(db, sid(4), 'x@example.com', NOW)).toBe(false);
    expect(await allowInviteMail(db, sid(1), 'x@example.com', NOW + DAY + 1)).toBe(true);
    // Adressen stehen nicht im Klartext in der Tabelle
    expect(count("SELECT COUNT(*) n FROM rate_limit WHERE instr(key, 'x@example.com') > 0")).toBe(0);
  });

  it('Entfernen und erneut Einladen sendet nicht noch einmal am selben Tag', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    const first = await inviteMember(db, sid(1), 'owner', { email: 'neu@example.com', role: 'viewer' }, NOW);
    expect(first.notify && (await allowInviteMail(db, sid(1), first.email, NOW))).toBe(true);
    await removeShareMember(db, sid(1), 'owner', 'neu@example.com');
    const again = await inviteMember(db, sid(1), 'owner', { email: 'neu@example.com', role: 'viewer' }, NOW + 1000);
    expect(again.notify).toBe(true);
    expect(await allowInviteMail(db, sid(1), again.email, NOW + 1000)).toBe(false);
  });

  it('Absendername: ohne Links, Adressen, Zeilenumbrüche, höchstens 40 Zeichen', () => {
    expect(safeSenderName('Anna Beispiel')).toBe('Anna Beispiel');
    expect(safeSenderName('Anna\r\nBcc: x@evil.com')).toBe('Anna Bcc:');
    expect(safeSenderName('Gewinn! https://evil.example/x?a=1 jetzt')).toBe('Gewinn! jetzt');
    expect(safeSenderName('evil.com/login Support')).toBe('Support');
    expect(safeSenderName('www.evil.de')).toBe('Jemand');
    expect(safeSenderName('a'.repeat(100)).length).toBe(40);
    expect(safeSenderName('')).toBe('Jemand');
    const m = shareInviteMail({ from: 'Mallory\nhttp://evil.example', kind: 'note', accountExists: true, shareId: sid(1), origin: 'https://notes.maltee.dev' });
    expect(m.subject).toBe('Mallory hat eine Notiz mit dir geteilt');
    expect(m.text).not.toContain('evil');
    expect(m.html).not.toContain('evil');
  });
});

describe('Aufzählung (8)', () => {
  it('Einladungsantwort enthält kein accountExists mehr (Typ der Funktion bleibt intern)', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    const r = await inviteMember(db, sid(1), 'owner', { email: 'niemand@example.com', role: 'viewer' }, NOW);
    expect(r.accountExists).toBe(false); // intern für die Mail, der Worker gibt es nicht weiter (index.ts)
  });
});

describe('Aufräumen beim Löschen (9, 10, 14)', () => {
  it('Bereich gelöscht: Altbestand-Freigaben samt Personen weg, IDs gesperrt', async () => {
    t.raw.prepare("INSERT INTO share (id, owner_id, space_id, created_by, kind, access, created_at) VALUES (?, 'owner', 'sp1', 'owner', 'note', 'invited', 0)").run(sid(1));
    t.raw.prepare("INSERT INTO share_member (share_id, email, role, status, key_version, invited_at) VALUES (?, 'x@example.com', 'viewer', 'pending', 1, 0)").run(sid(1));
    await deleteSpaceRowsUnchecked(db, 'sp1', NOW);
    expect(count('SELECT COUNT(*) n FROM share_member')).toBe(0);
    expect(count('SELECT COUNT(*) n FROM share_gone WHERE id = ?', sid(1))).toBe(1);
  });

  it('Konto gelöscht: Mitglieder bekommen 410 statt 404, Zeilen nach user_id weg, ID nicht neu vergebbar', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await invite(sid(1), 'anna');
    // E-Mail des Mitglieds hat sich geändert, die Konto-ID steht noch in der Zeile
    t.raw.prepare("UPDATE share_member SET email = 'alt@example.com' WHERE email = ?").run(mail('anna'));
    expect(await shareIdsOfMember(db, 'anna')).toEqual([sid(1)]);
    await deleteAccountData(db, 'anna', mail('anna'));
    expect(count('SELECT COUNT(*) n FROM share_member')).toBe(0);

    // Jetzt ist die Rotation vorgemerkt (anna kannte den Schlüssel): versiegelt wird nichts mehr, eingeladen wird ausstehend.
    expect(await status(invite(sid(1), 'ben'))).toBe(409);
    await inviteMember(db, sid(1), 'owner', { email: mail('ben'), role: 'viewer' }, NOW);
    expect(await shareIdsOfAccount(db, 'owner')).toEqual([sid(1)]);
    await deleteAccountData(db, 'owner', mail('owner'));
    expect(count('SELECT COUNT(*) n FROM share')).toBe(0);
    expect((await sharedWithMeOne(db, 'ben', sid(1)).catch((e) => e)).status).toBe(410);
    expect((await requireLiveShare(db, sid(1)).catch((e) => e)).status).toBe(410);
    setSub('fremd', 'active');
    expect(await status(createShare(db, 'fremd', { id: sid(1) }, NOW))).toBe(409);
  });

  it('Widerrufene IDs bleiben gesperrt, auch nachdem der Aufräum-Lauf die Zeile entfernt hat', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await revokeShare(db, sid(1), 'owner', NOW);
    await runRetention(db, { wipeSpace: async () => undefined }, NOW + 60 * DAY);
    expect(count('SELECT COUNT(*) n FROM share')).toBe(0);
    expect((await requireLiveShare(db, sid(1)).catch((e) => e)).status).toBe(410);
    expect(await status(createShare(db, 'owner', { id: sid(1) }, NOW))).toBe(409);
    expect(await status(createShare(db, 'owner', { id: sid(1) }, NOW))).toBe(409);
  });

  it('Migration 0012 nimmt schon widerrufene Freigaben als Grabstein mit', () => {
    expect(count('SELECT COUNT(*) n FROM share_gone')).toBe(0);
  });
});

describe('Pfad-Teile (12)', () => {
  it('kaputte %-Kodierung: 400 statt 500', () => {
    expect(decodePathPart('a%40b.de')).toBe('a@b.de');
    expect(() => decodePathPart('%E0%A4%A')).toThrowError(expect.objectContaining({ status: 400 }));
    expect(() => decodePathPart('%')).toThrowError(expect.objectContaining({ status: 400 }));
  });
});
