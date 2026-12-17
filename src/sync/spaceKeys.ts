import { ApiError, api } from '@/account/client';
import { accountKeyPair, keyUserId } from '@/account/keyState';
import { loadRing, saveRing } from '@/account/keystore';
import { encryptName } from './cloudName';
import { KeyRing, decrypt, encrypt, fromBase64Url, generateSecret, generateSpaceId, toBase64Url } from './crypto';
import { inviteProof, randomBytes, unwrapSpaceSecret, verifyInviteProof, wrapSpaceSecret } from './keys';

/** Bereichs-Schlüssel auf dem Gerät: vom Server holen und entpacken, lokal verschlüsselt zwischenspeichern (Start ohne Netz). */

const enc = (id: string) => encodeURIComponent(id);
const root = (spaceId: string) => `/api/spaces/${enc(spaceId)}`;

interface ServerKeys {
  current: number;
  keys: { version: number; wrapped: string }[];
}

/** Holt alle Versionen vom Server, entpackt sie mit dem privaten Konto-Schlüssel und trägt neue in den Schlüsselbund ein. */
export async function fetchSecrets(spaceId: string): Promise<{ current: number; secrets: Record<number, string> }> {
  const [{ privateKey }, server] = await Promise.all([accountKeyPair(), api<ServerKeys>('GET', `${root(spaceId)}/keys`)]);
  const secrets: Record<number, string> = {};
  for (const k of server.keys) secrets[k.version] = await unwrapSpaceSecret(privateKey, k.wrapped, spaceId, k.version);
  return { current: server.current, secrets };
}

/** Schlüsselbund eines Bereichs: erst der lokale Zwischenspeicher, danach (wenn möglich) der Abgleich mit dem Server. */
export async function loadKeyRing(spaceId: string): Promise<KeyRing | null> {
  const user = keyUserId();
  if (!user) return null;
  const cached = await loadRing(user, spaceId);
  let ring: KeyRing | null = cached?.secrets[1] ? await KeyRing.fromSecrets(cached.secrets, cached.current) : null;
  const sync = async () => {
    const s = await fetchSecrets(spaceId);
    if (!s.secrets[1]) throw new Error('Version 1 des Schlüssels fehlt');
    if (!ring) ring = await KeyRing.fromSecrets(s.secrets, s.current);
    else for (const [v, secret] of Object.entries(s.secrets)) await ring.add(Number(v), secret);
    if (ring.current < s.current && ring.has(s.current)) ring.current = s.current;
    await saveRing(user, spaceId, { current: ring.current, secrets: ring.allSecrets() });
  };
  try {
    await sync();
  } catch (e) {
    // Kein Netz: mit dem Zwischenspeicher starten. Abgelehnt (403 u. Ä.) oder gar nichts da: Fehler weitergeben.
    if (!ring || (e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
  }
  if (!ring) return null;
  const r = ring;
  let last = 0;
  r.refresh = async (force = false) => {
    if (!force && Date.now() - last < 10_000) return;
    last = Date.now();
    await sync();
  };
  return r;
}

/** Neuer Bereich: Geheimnis Version 1 erzeugen und für den Besitzer verpacken; der Server legt Bereich und Schlüssel in einem Schritt an. */
export async function createSpaceWithKey(vaultName?: string): Promise<{ spaceId: string; secret: string }> {
  const { publicKey } = await accountKeyPair();
  const secret = generateSecret();
  const id = generateSpaceId();
  // Der Name des Vaults geht verschlüsselt mit dem neuen Bereichs-Schlüssel mit: Der Server sieht ihn nie.
  const nameEnc = vaultName ? await encryptName(await KeyRing.fromSecrets({ 1: secret }), id, vaultName) : undefined;
  await api('POST', '/api/spaces', { id, wrappedKey: await wrapSpaceSecret(publicKey, secret, id, 1), ...(nameEnc ? { nameEnc } : {}) });
  const user = keyUserId();
  if (user) await saveRing(user, id, { current: 1, secrets: { 1: secret } });
  return { spaceId: id, secret };
}

/**
 * Altbestand aus Phase 1: Das Geheimnis steht noch im lokalen Speicher. Hat der Server noch keinen Schlüssel für dieses
 * Konto, wird es als Version 1 verpackt und abgelegt; danach darf es aus dem lokalen Speicher verschwinden.
 * Gibt `true` zurück, wenn der Server danach einen Schlüssel für das Konto hat.
 */
export async function migrateLegacySecret(spaceId: string, secret: string): Promise<boolean> {
  const server = await api<ServerKeys>('GET', `${root(spaceId)}/keys`);
  if (server.keys.some((k) => k.version === 1)) return true;
  const { publicKey } = await accountKeyPair();
  await api('PUT', `${root(spaceId)}/keys/me`, { version: 1, wrapped: await wrapSpaceSecret(publicKey, secret, spaceId, 1) });
  return true;
}

// ---- Einladungen ------------------------------------------------------------------------------------------------------

/** Einladungslink ohne Bereichs-Schlüssel: nur ein Einladungs-Geheimnis, das der Server verschlüsselt (mit dem Bereichs-Schlüssel) ablegt. */
export async function createInvite(spaceId: string, ring: KeyRing, role: 'editor' | 'viewer'): Promise<{ token: string; inviteSecret: string }> {
  const inviteSecret = toBase64Url(randomBytes(32));
  const encSecret = toBase64Url(await encrypt(ring, fromBase64Url(inviteSecret)));
  const { token } = await api<{ token: string }>('POST', `${root(spaceId)}/invites`, { role, encSecret, keyVersion: ring.current });
  return { token, inviteSecret };
}

/** Eingeladener löst die Einladung ein: öffentlicher Schlüssel des Kontos, bestätigt mit dem Einladungs-Geheimnis aus dem Link. */
export async function acceptInviteWithProof(token: string, inviteSecret: string): Promise<{ spaceId: string; role: string; status: 'active' | 'pending_key' }> {
  const { publicKey } = await accountKeyPair();
  return api('POST', '/api/invites/accept', { token, proof: await inviteProof(fromBase64Url(inviteSecret), publicKey) });
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'editor' | 'viewer';
  status: 'active' | 'pending_key';
  publicKey: string | null;
  proof: string | null;
  invite: { encSecret: string; keyVersion: number } | null;
}

export interface MemberList {
  members: Member[];
  keyVersion: number;
  needsRotation: boolean;
}

export const fetchMembers = (spaceId: string) => api<MemberList>('GET', `${root(spaceId)}/members`);

/**
 * Prüft, ob der öffentliche Schlüssel eines Mitglieds echt ist: Er muss zum Nachweis (HMAC mit dem Einladungs-Geheimnis)
 * passen, den nur der Link-Besitzer und Mitglieder bilden können. Der Server kann keinen eigenen Schlüssel unterschieben.
 */
export async function memberKeyIsGenuine(m: Member, ring: KeyRing): Promise<boolean> {
  if (!m.publicKey || !m.proof || !m.invite || !ring.has(m.invite.keyVersion)) return false;
  try {
    const inviteSecret = await decrypt(ring, fromBase64Url(m.invite.encSecret));
    return await verifyInviteProof(inviteSecret, fromBase64Url(m.publicKey), m.proof);
  } catch {
    return false;
  }
}

/** Alle Versionen des Bereichs-Geheimnisses für den öffentlichen Schlüssel eines Mitglieds verpacken. */
export async function wrapAllVersions(ring: KeyRing, spaceId: string, publicKey: Uint8Array) {
  const keys: { version: number; wrapped: string }[] = [];
  for (const v of ring.versions()) keys.push({ version: v, wrapped: await wrapSpaceSecret(publicKey, ring.secret(v), spaceId, v) });
  return keys;
}

export interface ApprovalResult {
  approved: string[];
  /** Nachweis falsch oder fehlend: Das Mitglied bleibt ohne Schlüssel. */
  rejected: string[];
}

/** Besitzer-Gerät: wartende Mitglieder prüfen und freigeben. */
export async function approvePending(spaceId: string, ring: KeyRing, list?: MemberList): Promise<ApprovalResult> {
  const { members } = list ?? (await fetchMembers(spaceId));
  const result: ApprovalResult = { approved: [], rejected: [] };
  for (const m of members) {
    if (m.status !== 'pending_key') continue;
    if (!(await memberKeyIsGenuine(m, ring))) {
      result.rejected.push(m.userId);
      continue;
    }
    const keys = await wrapAllVersions(ring, spaceId, fromBase64Url(m.publicKey!));
    await api('POST', `${root(spaceId)}/members/${enc(m.userId)}/keys`, { keys });
    result.approved.push(m.userId);
  }
  return result;
}

// ---- Mitglied entfernen und Schlüssel rotieren ----------------------------------------------------------------------

/**
 * Besitzer-Gerät: neue Version des Bereichs-Schlüssels (n+1) erzeugen, für alle aktiven Mitglieder verpacken und hochladen.
 * Öffentliche Schlüssel kommen vom Server – deshalb wird jeder gegen den Einladungs-Nachweis geprüft; ein vom Server untergeschobener
 * Schlüssel bricht die Rotation ab. Mitglieder aus der Zeit vor Phase 2 haben keinen Nachweis (Vertrauen beim ersten Mal, siehe Konzept).
 */
export function rotateKey(spaceId: string, ring: KeyRing): Promise<number> {
  // Eine Rotation zur Zeit je Bereich (Entfernen und Hinweis „Mitglieder geändert“ lösen sie beide aus).
  const running = rotations.get(spaceId);
  if (running) return running;
  const job = doRotate(spaceId, ring).finally(() => rotations.delete(spaceId));
  rotations.set(spaceId, job);
  return job;
}
const rotations = new Map<string, Promise<number>>();

async function doRotate(spaceId: string, ring: KeyRing): Promise<number> {
  let list = await fetchMembers(spaceId);
  if (list.keyVersion !== ring.current) {
    await ring.refresh?.(true);
    list = await fetchMembers(spaceId);
  }
  if (list.keyVersion !== ring.current) throw new Error('Dieses Gerät kennt die aktuelle Schlüssel-Version noch nicht.');
  const { publicKey: mine } = await accountKeyPair();
  const version = ring.current + 1;
  const secret = generateSecret();
  const keys: { userId: string; wrapped: string }[] = [];
  for (const m of list.members.filter((x) => x.status === 'active')) {
    let pub: Uint8Array;
    if (m.role === 'owner') pub = mine;
    else if (m.publicKey) {
      if (!(await memberKeyIsGenuine(m, ring))) throw new Error(`Der Schlüssel von ${m.email} lässt sich nicht bestätigen. Rotation abgebrochen.`);
      pub = fromBase64Url(m.publicKey);
    } else pub = fromBase64Url((await api<{ publicKey: string }>('GET', `/api/users/${enc(m.userId)}/public-key`)).publicKey);
    keys.push({ userId: m.userId, wrapped: await wrapSpaceSecret(pub, secret, spaceId, version) });
  }
  await api('POST', `${root(spaceId)}/rotate`, { version, keys });
  await ring.add(version, secret);
  ring.current = version;
  const user = keyUserId();
  if (user) await saveRing(user, spaceId, { current: ring.current, secrets: ring.allSecrets() });
  return version;
}

/** Besitzer entfernt ein Mitglied: der Server sperrt es sofort aus, danach wird der Schlüssel rotiert (neue Nachrichten nur noch mit n+1). */
export async function removeMemberAndRotate(spaceId: string, userId: string, ring: KeyRing): Promise<void> {
  await api('DELETE', `${root(spaceId)}/members/${enc(userId)}`);
  await rotateKey(spaceId, ring);
}

/** Name des Vaults in der Cloud ablegen (verschlüsselt mit der aktuellen Version des Bereichs-Schlüssels). Nur der Besitzer darf das. */
export async function putSpaceName(spaceId: string, ring: KeyRing, name: string): Promise<void> {
  await api('PUT', `${root(spaceId)}/name`, { nameEnc: await encryptName(ring, spaceId, name) });
}
