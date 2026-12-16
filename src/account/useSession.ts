import { betaEnabled } from '@/sync/beta';
import { authClient } from './client';

export interface AccountUser {
  id: string;
  name: string;
  email: string;
}

/** Angemeldeter Nutzer (`null` = nicht angemeldet, `undefined` = wird noch geladen). */
export function useSession() {
  // Der Schalter ändert sich während eines Seitenaufrufs nie, die Reihenfolge der Hooks bleibt also gleich.
  if (!betaEnabled()) return { user: null, sessionId: undefined, pending: false, refetch: async () => {} };
  // eslint-disable-next-line react-hooks/rules-of-hooks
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
  if (!betaEnabled()) return null;
  const { data } = await authClient.getSession();
  return (data?.user as AccountUser | undefined) ?? null;
}
