import { isTauri } from '@/platform';
import { openExternal } from '@/platform/openExternal';
import { ID, appLoginUrl, challengeOf, codeFromLink, makeVerifier, pasteCode, type AppScheme } from './appLoginCore';
import { ApiError, apiOrigin, authClient, storeToken } from './client';

/**
 * Anmeldung der Desktop-App über den System-Browser (RFC 8252, PKCE-artig; Server: `server/src/appLogin.ts`).
 * Die App erzeugt einen `verifier` (bleibt nur im Arbeitsspeicher dieses Versuchs) und schickt dessen SHA-256 als `challenge`.
 * Im Browser bestätigt die Person (Google/Apple/Passkey/E-Mail-Code gehen dort wie im Web) und bekommt einen Einmal-Code,
 * der per Deep Link `mitschrift://auth?r=…&code=…` (oder von Hand) zurück in die App kommt. Erst `claim` mit Code **und** Verifier
 * liefert die Sitzung. In keiner Adresse steht ein Sitzungs-Token.
 */

/** Schema dieser App: Beta hat eine eigene Kennung. */
async function ownScheme(): Promise<AppScheme> {
  try {
    const { getIdentifier } = await import('@tauri-apps/api/app');
    return (await getIdentifier()).endsWith('.beta') ? 'mitschrift-beta' : 'mitschrift';
  } catch {
    return 'mitschrift';
  }
}

export interface AppLoginAttempt {
  requestId: string;
  /** Code (Link oder nur Code) abgeben. `ok` = angemeldet; sonst Text für die Oberfläche. */
  submit(input: string): Promise<{ ok: boolean; error?: string }>;
  /** Abbrechen und aufräumen (Deep-Link-Hörer weg, Verifier vergessen). */
  cancel(): void;
}

/**
 * Startet einen Versuch: Anfrage am Server anlegen, System-Browser öffnen, auf den Deep Link warten.
 * `onSignedIn` kommt, wenn der Deep Link die Anmeldung abgeschlossen hat; `onError` bei einem Fehler dort.
 */
export async function startAppLogin(cb: { onSignedIn: () => void; onError: (message: string) => void }): Promise<AppLoginAttempt> {
  if (!isTauri) throw new Error('Nur in der App.');
  let verifier: string | null = makeVerifier();
  const res = await fetch(`${apiOrigin}/api/auth/app-login/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge: await challengeOf(verifier) }),
  });
  if (!res.ok) throw new ApiError(res.status, res.status === 429 ? 'Zu viele Versuche. Bitte warte einen Moment.' : 'Die Anmeldung konnte nicht gestartet werden.');
  const { requestId } = (await res.json()) as { requestId: string };
  if (!ID.test(requestId)) throw new Error('Unerwartete Antwort des Servers.');

  let busy = false;
  const submit = async (input: string): Promise<{ ok: boolean; error?: string }> => {
    const code = pasteCode(input, requestId);
    if (!code) return { ok: false, error: 'Das ist nicht der Code aus dem Browser.' };
    if (!verifier || busy) return { ok: false, error: 'Die Anmeldung läuft schon oder wurde abgebrochen.' };
    busy = true;
    try {
      const r = await fetch(`${apiOrigin}/api/auth/app-login/claim`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, code, verifier }),
      });
      if (!r.ok) {
        return { ok: false, error: r.status === 429 ? 'Zu viele Versuche. Bitte warte einen Moment.' : 'Die Anmeldung ist abgelaufen oder der Code stimmt nicht. Bitte neu starten.' };
      }
      const token = r.headers.get('set-auth-token');
      if (!token) return { ok: false, error: 'Der Server hat keine Sitzung geschickt.' };
      await storeToken(token);
      verifier = null;
      authClient.$store.notify('$sessionSignal'); // die Anmeldung kam an der Anmelde-Bibliothek vorbei: Sitzung neu laden
      return { ok: true };
    } catch {
      return { ok: false, error: 'Der Server ist nicht erreichbar.' };
    } finally {
      busy = false;
    }
  };

  let unlisten: (() => void) | null = null;
  const stop = () => {
    unlisten?.();
    unlisten = null;
    verifier = null;
  };
  try {
    const { onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
    unlisten = await onOpenUrl((urls) => {
      for (const url of urls) {
        const code = codeFromLink(url, requestId);
        if (!code) continue; // fremder oder anderer Link: ignorieren
        void submit(url).then((r) => {
          if (r.ok) {
            stop();
            cb.onSignedIn();
          } else cb.onError(r.error ?? 'Die Anmeldung hat nicht geklappt.');
        });
        return;
      }
    });
  } catch {
    /* Deep Link nicht verfügbar (z. B. Entwicklung auf macOS): Code von Hand einfügen */
  }

  await openExternal(appLoginUrl(requestId, await ownScheme()));
  return {
    requestId,
    submit: async (input) => {
      const r = await submit(input);
      if (r.ok) stop();
      return r;
    },
    cancel: stop,
  };
}
