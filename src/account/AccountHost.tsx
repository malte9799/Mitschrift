import { useEffect } from 'react';
import { alertDialog } from '@/ui/Dialog';
import { completePendingJoin, getEngine } from '@/sync';
import { LoginDialog } from './LoginDialog';
import { useSession } from './useSession';

/**
 * Einmal im Layout einbinden: Anmelde-Dialog, und nach dem Anmelden
 * (1) einen wartenden Beitritt zu einem Bereich fortsetzen, (2) einen abgelehnten Sync neu verbinden.
 */
export function AccountHost() {
  const { user } = useSession();
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    getEngine()?.retry();
    void completePendingJoin().then(async (r) => {
      if (r.kind === 'error') await alertDialog(r.message);
      if (r.kind === 'joined') window.setTimeout(() => location.reload(), 150);
    });
  }, [userId]);

  return <LoginDialog />;
}
