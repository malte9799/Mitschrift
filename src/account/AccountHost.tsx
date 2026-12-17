import { useEffect, useRef } from 'react';
import { alertDialog } from '@/ui/Dialog';
import { betaEnabled } from '@/sync/beta';
import { completePendingJoin, getEngine, getPendingJoin, startSync } from '@/sync';
import { startSharing } from '@/sync/sharing';
import { KeyDialog } from './KeyDialog';
import { LoginDialog } from './LoginDialog';
import { UnlockInbox } from './UnlockViews';
import { openKeyDialog } from './keyDialogStore';
import { refreshKeyState, useKeyState } from './keyState';
import { useSession } from './useSession';

/**
 * Einmal im Layout einbinden: Anmelde- und Schlüssel-Dialog. Nach dem Anmelden:
 * (1) Verschlüsselungs-Zustand bestimmen und, wenn nötig, Einrichten bzw. Entsperren anbieten,
 * (2) sobald entsperrt: einen wartenden Beitritt fortsetzen, einen abgelehnten Sync neu verbinden, Sync starten.
 */
export function AccountHost() {
  return betaEnabled() ? <AccountHostInner /> : null;
}

function AccountHostInner() {
  const { user } = useSession();
  const userId = user?.id;
  const keyState = useKeyState();
  const prompted = useRef('');

  useEffect(() => {
    void refreshKeyState();
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    if (keyState === 'ready') {
      getEngine()?.retry();
      void startSync();
      void startSharing();
      void completePendingJoin().then(async (r) => {
        if (r.kind === 'error') await alertDialog(r.message);
        if (r.kind === 'joined') window.setTimeout(() => location.reload(), 150);
      });
    } else if ((keyState === 'setup' || keyState === 'locked') && prompted.current !== `${userId}:${keyState}`) {
      // Einmal je Konto und Zustand von selbst anbieten; danach über Einstellungen → Konto.
      prompted.current = `${userId}:${keyState}`;
      const why = getPendingJoin() ? 'Zum Beitreten zu einem geteilten Bereich brauchst du die Verschlüsselung.' : undefined;
      openKeyDialog(keyState === 'setup' ? 'setup' : 'unlock', why);
    }
  }, [userId, keyState]);

  return (
    <>
      <LoginDialog />
      <KeyDialog />
      <UnlockInbox />
    </>
  );
}
