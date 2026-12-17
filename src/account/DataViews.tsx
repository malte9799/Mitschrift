import { useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { ApiError, api, authClient, clearToken } from './client';
import { forgetKeys } from './keyState';
import { fetchDeletionPreview, ROLE_LABEL, spaceLabel, type DeletionPreview } from './manage';
import { useSession } from './useSession';

/** Text der Rückfrage vor dem Löschen: nennt alles, was verschwindet, und die betroffenen Mitglieder. */
export function deletionWarning(p: DeletionPreview): string {
  const lines = ['Konto endgültig löschen? Das lässt sich nicht rückgängig machen.', '', 'Gelöscht werden: dein Konto, alle Geräte-Sitzungen, deine Schlüssel und Passkeys, dein Abo (es wird gekündigt), die Cloud-Kopien deiner Vaults und alles, was du teilst, samt den verschlüsselten Daten auf dem Server.'];
  if (p.ownedSpaces.length) {
    lines.push('', 'Diese Vaults liegen in der Cloud:');
    for (const s of p.ownedSpaces) {
      lines.push(s.others.length ? `• ${spaceLabel(s.id)} – ${s.others.length} weitere ${s.others.length === 1 ? 'Person verliert' : 'Personen verlieren'} den Zugriff: ${s.others.map((o) => `${o.email} (${ROLE_LABEL[o.role]})`).join(', ')}` : `• ${spaceLabel(s.id)} – nur du`);
    }
  }
  if (p.memberships) lines.push('', `Aus ${p.memberships === 1 ? 'einem fremden Vault' : `${p.memberships} fremden Vaults`} trittst du aus; die anderen Mitglieder behalten ihre Daten.`);
  lines.push('', 'Notizen auf deinen Geräten bleiben erhalten. Sichere sie vorher, wenn du sie woanders brauchst (Einstellungen → Speicher & Backup).');
  return lines.join('\n');
}

/** Einstellungen → Konto → Daten: Export (das vorhandene Backup) und Konto löschen (DSGVO). */
export function DataSettings({ onBackup }: { onBackup: () => void }) {
  const { user, refetch } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!user) return <span className="mb-settings-value">Bitte anmelden.</span>;

  async function deleteAccount() {
    setError('');
    let preview: DeletionPreview;
    try {
      preview = await fetchDeletionPreview();
    } catch (e) {
      return setError(e instanceof ApiError ? e.message : 'Deine Vaults in der Cloud konnten nicht geladen werden.');
    }
    if (!(await confirmDialog(deletionWarning(preview), { confirmLabel: 'Konto löschen', danger: true }))) return;
    setBusy(true);
    try {
      await api('DELETE', '/api/account');
    } catch (e) {
      setBusy(false);
      return setError(e instanceof ApiError ? e.message : 'Das Konto konnte nicht gelöscht werden.');
    }
    await authClient.signOut().catch(() => undefined);
    await clearToken();
    await forgetKeys().catch(() => undefined);
    await refetch();
    setBusy(false);
    // Der lokale Sync-Zustand gehört zu einem Bereich, den es nicht mehr gibt.
    if (preview.ownedSpaces.length || preview.memberships) location.reload();
  }

  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 460 }} aria-label="Daten">
      <div style={{ display: 'grid', gap: 6 }}>
        <span>Alles exportieren</span>
        <span className="mb-settings-value">Deine Notizen liegen auf deinen Geräten. Das Backup enthält alles als eine Datei, ohne Konto und ohne Server.</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={onBackup}>
            Backup sichern …
          </button>
        </span>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <span>Konto löschen</span>
        <span className="mb-settings-value">Löscht dein Konto und alles, was der Server von dir hat. Die Cloud-Kopien deiner Vaults und deine Freigaben werden gelöscht, das Abo wird gekündigt. Notizen auf deinen Geräten bleiben.</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-danger" disabled={busy} onClick={() => void deleteAccount()}>
            {busy ? 'Lösche …' : 'Konto löschen …'}
          </button>
        </span>
      </div>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
