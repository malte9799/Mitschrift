import { useEffect } from 'react';
import { authClient } from './client';
import { allowSessionQuery, shouldQuerySession } from './sessionGate';

export interface AccountUser {
  id: string;
  name: string;
  email: string;
}

/** Angemeldeter Nutzer (`null` = nicht angemeldet, `undefined` = wird noch geladen). */
export function useSession() {
  const s = authClient.useSession();
  const user = s.data?.user as AccountUser | undefined;
  return {
    user: s.isPending ? undefined : (user ?? null),
    sessionId: s.data?.session?.id as string | undefined,
    pending: s.isPending,
    refetch: s.refetch,
  };
}

/** Einmalige Abfrage (außerhalb von React). */
export async function currentUser(): Promise<AccountUser | null> {
  const { data, error } = await authClient.getSession();
  // Server nicht erreichbar oder gestört (5xx): wie offline behandeln, nicht als „abgemeldet“ – sonst stoppt der Sync, obwohl die Sitzung gilt.
  if (!data && error && error.status >= 500) throw new Error(`Server: ${error.status}`);
  return (data?.user as AccountUser | undefined) ?? null;
}

/** Konto-Einstellungen geöffnet: die Sitzung darf (einmal) abgefragt werden, auch ohne Marker. */
export function useProbeSession(active: boolean) {
  useEffect(() => {
    if (!active || shouldQuerySession()) return;
    allowSessionQuery();
    authClient.$store.notify('$sessionSignal');
  }, [active]);
}
