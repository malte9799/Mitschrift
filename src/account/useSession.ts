import { authClient } from './client';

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
  const { data } = await authClient.getSession();
  return (data?.user as AccountUser | undefined) ?? null;
}
