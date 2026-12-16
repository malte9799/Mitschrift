import { isTauri } from '@/platform';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import { randomBytes, unwrapAmkWithPasskey, wrapAmkWithPasskey } from '@/sync/keys';
import { api } from './client';
import { exportAmk, unlockWithAmk } from './keyState';
import { currentUser } from './useSession';

/**
 * Entsperren mit Passkey (Face ID, Touch ID, Windows Hello …) über WebAuthn mit der PRF-Erweiterung – nur zum Entsperren des
 * Konto-Schlüssels, nicht zum Anmelden. Der Passkey liefert für einen festen Salt eine geheime Ausgabe (PRF), die den Konto-Schlüssel
 * verpackt (HKDF → AES-GCM). Der Server hält nur Salt und Verpacktes. RP-ID ist der aktuelle Hostname (`notes.maltee.dev`, lokal `localhost`);
 * erkannte (synchronisierte) Passkeys aus iCloud-Schlüsselbund oder Google-Passwortmanager funktionieren so auch auf einem neuen Gerät.
 */
export interface PasskeyInfo {
  credentialId: string;
  salt: string;
  wrappedAmk: string;
  label: string;
  createdAt: number;
}

/** Fehler mit Text für die Oberfläche; `code` unterscheidet „Abbruch“ und „kein PRF“. */
export class PasskeyError extends Error {
  constructor(
    public code: 'cancelled' | 'no-prf' | 'unsupported' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

const NO_PRF =
  'Dieser Passkey bzw. dieser Anbieter unterstützt die nötige PRF-Erweiterung nicht (z. B. manche Sicherheitsschlüssel, ältere Browser oder Windows Hello). Du kannst ihn in deinen Passwörtern/Passkeys wieder löschen und stattdessen den Wiederherstellungsschlüssel oder ein anderes Gerät nutzen.';

/** `yes`: Browser meldet PRF · `maybe`: WebAuthn da, PRF lässt sich erst beim Anlegen prüfen · `no`: nicht nutzbar (auch in der Tauri-App). */
export type PasskeySupport = 'yes' | 'maybe' | 'no';

export async function passkeySupport(): Promise<PasskeySupport> {
  if (isTauri || typeof window === 'undefined') return 'no';
  if (!window.isSecureContext || !('PublicKeyCredential' in window) || !navigator.credentials?.create || !navigator.credentials?.get) return 'no';
  try {
    const caps = await (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.();
    if (caps && 'extension:prf' in caps) return caps['extension:prf'] ? 'yes' : 'no';
  } catch {
    /* ältere Browser: unbekannt */
  }
  return 'maybe';
}

const rpId = () => location.hostname;
const bs = (u: Uint8Array) => u as unknown as BufferSource;

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };
const prfOf = (c: PublicKeyCredential) => (c.getClientExtensionResults() as PrfResults).prf;

function wrapError(e: unknown): PasskeyError {
  if (e instanceof PasskeyError) return e;
  if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return new PasskeyError('cancelled', 'Abgebrochen.');
  if (e instanceof DOMException && e.name === 'InvalidStateError') return new PasskeyError('failed', 'Dieser Passkey ist auf diesem Gerät schon eingerichtet.');
  return new PasskeyError('failed', e instanceof Error && e.message ? e.message : 'Der Passkey hat nicht funktioniert.');
}

export const listPasskeys = () => api<{ passkeys: PasskeyInfo[] }>('GET', '/api/passkeys').then((r) => r.passkeys);
export const removePasskey = (credentialId: string) => api('DELETE', `/api/passkeys/${encodeURIComponent(credentialId)}`).then(() => undefined);

/** PRF-Ausgabe eines bekannten Passkeys holen (eine Abfrage, eine Authentifizierung). */
async function evalPrf(credentialId: string, salt: Uint8Array): Promise<Uint8Array> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: bs(randomBytes(32)),
      rpId: rpId(),
      allowCredentials: [{ type: 'public-key', id: bs(fromBase64Url(credentialId)) }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: bs(salt) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const out = cred && prfOf(cred)?.results?.first;
  if (!out) throw new PasskeyError('no-prf', NO_PRF);
  return new Uint8Array(out);
}

/**
 * Neuen Passkey anlegen und den Konto-Schlüssel damit verpacken (Gerät muss entsperrt sein). Liefert der Browser die PRF-Ausgabe
 * schon beim Anlegen, bleibt es bei einer Abfrage; sonst folgt eine zweite. Kennt der Passkey kein PRF, bricht es mit `no-prf` ab.
 */
export async function addPasskey(label: string): Promise<PasskeyInfo> {
  const user = await currentUser();
  if (!user) throw new PasskeyError('failed', 'Bitte anmelden.');
  try {
    const amk = await exportAmk();
    const salt = randomBytes(32);
    const existing = await listPasskeys();
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Mitschrift', id: rpId() },
        user: { id: bs(new TextEncoder().encode(user.id).slice(0, 64)), name: user.email, displayName: user.name || user.email },
        challenge: bs(randomBytes(32)),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        // Auffindbar (resident) und mit Nutzerprüfung: so landet er im synchronisierten Schlüsselbund und ist auf neuen Geräten da.
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: existing.map((p) => ({ type: 'public-key' as const, id: bs(fromBase64Url(p.credentialId)) })),
        extensions: { prf: { eval: { first: bs(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!cred) throw new PasskeyError('cancelled', 'Abgebrochen.');
    const credentialId = toBase64Url(new Uint8Array(cred.rawId));
    const prf = prfOf(cred);
    let out: Uint8Array | null = prf?.results?.first ? new Uint8Array(prf.results.first) : null;
    if (!out) {
      if (prf?.enabled !== true) throw new PasskeyError('no-prf', NO_PRF);
      out = await evalPrf(credentialId, salt);
    }
    const wrappedAmk = toBase64Url(await wrapAmkWithPasskey(amk, out, user.id, credentialId));
    const info = { credentialId, salt: toBase64Url(salt), wrappedAmk, label: label.trim().slice(0, 60) || 'Passkey' };
    await api('POST', '/api/passkeys', info);
    return { ...info, createdAt: Date.now() };
  } catch (e) {
    throw wrapError(e);
  }
}

/** Mit einem der hinterlegten Passkeys entsperren. `passkeys` am besten vorher laden (Safari verlangt die Berührung direkt nach dem Tippen). */
export async function unlockWithPasskey(passkeys: PasskeyInfo[]): Promise<void> {
  const user = await currentUser();
  if (!user) throw new PasskeyError('failed', 'Bitte anmelden.');
  if (!passkeys.length) throw new PasskeyError('failed', 'Für dieses Konto ist kein Passkey eingerichtet.');
  try {
    const evalByCredential: Record<string, { first: BufferSource }> = {};
    for (const p of passkeys) evalByCredential[p.credentialId] = { first: bs(fromBase64Url(p.salt)) };
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: bs(randomBytes(32)),
        rpId: rpId(),
        allowCredentials: passkeys.map((p) => ({ type: 'public-key' as const, id: bs(fromBase64Url(p.credentialId)) })),
        userVerification: 'required',
        extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!cred) throw new PasskeyError('cancelled', 'Abgebrochen.');
    const used = passkeys.find((p) => p.credentialId === toBase64Url(new Uint8Array(cred.rawId)));
    const out = prfOf(cred)?.results?.first;
    if (!used || !out) throw new PasskeyError('no-prf', NO_PRF);
    let amk: Uint8Array;
    try {
      amk = await unwrapAmkWithPasskey(fromBase64Url(used.wrappedAmk), new Uint8Array(out), user.id, used.credentialId);
    } catch {
      throw new PasskeyError('failed', 'Der Passkey passt nicht zu diesem Konto-Schlüssel. Entferne ihn und richte ihn neu ein.');
    }
    await unlockWithAmk(user.id, amk);
  } catch (e) {
    throw wrapError(e);
  }
}
