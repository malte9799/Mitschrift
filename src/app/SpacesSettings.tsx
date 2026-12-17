import { useCallback, useEffect, useState } from 'react';
import { ApiError, useBilling, useKeyState, useSession } from '@/account';
import { describeBilling } from '@/account/billing';
import { deleteSpaceOnServer, fetchOverview, formatBytes, spaceLabel, type Overview } from '@/account/manage';
import { openLogin } from '@/account';
import { useSyncConfig } from '@/sync';
import { loadKeyRing } from '@/sync/spaceKeys';
import { decryptName } from '@/sync/cloudName';
import { listSpacesWithNames } from './spaceNames';
import { confirmDialog } from '@/ui/Dialog';
import { setVaultManagerOpen } from '@/storage/vault';

/**
 * Einstellungen → Konto → Speicher: belegter Platz je Vault in der Cloud, Abo. Teilen mit anderen Personen (Mitglieder, Einladungen)
 * gibt es hier noch nicht – Sync läuft zwischen den eigenen Geräten. Ein Vault wird in „Vaults verwalten“ synchronisiert bzw. getrennt.
 */
export function SpacesSettings() {
  const { user } = useSession();
  const keyState = useKeyState();
  const billing = useBilling(user?.id);
  const link = useSyncConfig();
  const [data, setData] = useState<Overview | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const userId = user?.id;

  const load = useCallback(async () => {
    try {
      const overview = await fetchOverview();
      setData({ ...overview, spaces: overview.spaces.filter((s) => s.owner?.userId === userId) });
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Die Vaults in der Cloud konnten nicht geladen werden.');
    }
  }, [userId]);

  useEffect(() => {
    if (userId) void load();
    else setData(null);
  }, [userId, load]);

  // Namen der Vaults entschlüsseln (nur mit entsperrtem Konto).
  useEffect(() => {
    if (!userId || keyState !== 'ready') return setNames({});
    let stale = false;
    void listSpacesWithNames(loadKeyRing, decryptName).then((n) => !stale && setNames(n), () => undefined);
    return () => {
      stale = true;
    };
  }, [userId, keyState, data?.spaces.length]);

  if (!user) {
    return (
      <span className="mb-settings-btns">
        <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
          Anmelden
        </button>
      </span>
    );
  }

  const destroy = async (id: string) => {
    const name = names[id] ?? spaceLabel(id);
    if (!(await confirmDialog(`Die Cloud-Kopie von „${name}“ löschen? Auf deinen Geräten bleiben die Notizen, werden aber nicht mehr synchronisiert. Das lässt sich nicht rückgängig machen.`, { confirmLabel: 'Cloud-Kopie löschen', danger: true }))) return;
    try {
      await deleteSpaceOnServer(id);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Das Löschen hat nicht geklappt.');
    }
    await load();
  };

  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 460 }} aria-label="Speicher in der Cloud">
      <div style={{ display: 'grid', gap: 2 }} aria-label="Speicher">
        <span>
          Speicher: {data ? formatBytes(data.totalBytes) : '…'}
          <span className="mb-settings-value"> in der Cloud (verschlüsselt)</span>
        </span>
        <span className="mb-settings-value">Abo: {billing ? describeBilling(billing) : '…'}</span>
      </div>
      {data?.spaces.length === 0 && <span className="mb-settings-value">Noch kein Vault in der Cloud. Schalte den Sync für einen Vault unter „Vaults verwalten“ ein.</span>}
      {data?.spaces.map((s) => (
        <div key={s.id} style={{ display: 'grid', gap: 4 }} role="group" aria-label={names[s.id] ?? spaceLabel(s.id)}>
          <span>
            {names[s.id] ?? spaceLabel(s.id)}
            <span className="mb-settings-value">
              {s.usage ? ` · ${formatBytes(s.usage.bytes)}` : ''}
              {link?.spaceId === s.id ? ' · auf diesem Gerät offen' : ''}
            </span>
          </span>
          <span className="mb-settings-btns">
            <button type="button" className="b-btn" onClick={() => void destroy(s.id)}>
              Cloud-Kopie löschen …
            </button>
          </span>
        </div>
      ))}
      <span className="mb-settings-btns">
        <button type="button" className="b-btn" onClick={() => setVaultManagerOpen(true)}>
          Vaults verwalten …
        </button>
      </span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
