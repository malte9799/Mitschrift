import { useCallback, useEffect, useState } from 'react';
import { ApiError, useBilling, useKeyState, useSession } from '@/account';
import { describeBilling } from '@/account/billing';
import { changeRole, deleteSpaceOnServer, fetchOverview, formatBytes, leaveSpaceOnServer, ROLE_LABEL, spaceLabel, type Overview, type OverviewSpace } from '@/account/manage';
import { openLogin } from '@/account';
import { getSyncConfig, leaveSpace as disconnectHere } from '@/sync';
import { loadKeyRing, removeMemberAndRotate } from '@/sync/spaceKeys';
import { confirmDialog } from '@/ui/Dialog';

/** Einstellungen → Konto → Bereiche & Speicher: eigene und geteilte Bereiche, Mitglieder und Rollen, belegter Platz, Verlassen und Löschen. */
export function SpacesSettings() {
  const { user } = useSession();
  const keyState = useKeyState();
  const billing = useBilling(user?.id);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const here = getSyncConfig()?.spaceId;

  const load = useCallback(async () => {
    try {
      setData(await fetchOverview());
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Die Bereiche konnten nicht geladen werden.');
    }
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (userId) void load();
    else setData(null);
  }, [userId, load]);

  if (!user) {
    return (
      <span className="mb-settings-btns">
        <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
          Anmelden
        </button>
      </span>
    );
  }

  /** Wenn dieses Gerät den Bereich gerade synchronisiert: lokal trennen (Notizen bleiben) und neu laden. */
  async function dropHere(spaceId: string) {
    if (here !== spaceId) return;
    await disconnectHere();
    window.setTimeout(() => location.reload(), 150);
  }

  async function run(key: string, job: () => Promise<void>, failure: string) {
    setBusy(key);
    setError('');
    try {
      await job();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : failure);
    }
    setBusy('');
    await load();
  }

  const members = (s: OverviewSpace) => s.members.filter((m) => m.userId !== user.id);

  const leave = async (s: OverviewSpace) => {
    const warn = `${spaceLabel(s.id)} verlassen? Du verlierst den Zugriff. Die Notizen des Bereichs auf diesem Gerät bleiben, danach wird nichts mehr abgeglichen. Zurück kommst du nur mit einer neuen Einladung.`;
    if (!(await confirmDialog(warn, { confirmLabel: 'Verlassen', danger: true }))) return;
    await run(`leave:${s.id}`, async () => {
      await leaveSpaceOnServer(s.id);
      await dropHere(s.id);
    }, 'Das Verlassen hat nicht geklappt.');
  };

  const remove = async (s: OverviewSpace, userIdToRemove: string, email: string) => {
    if (!(await confirmDialog(`${email} aus ${spaceLabel(s.id)} entfernen? Das Mitglied verliert sofort den Zugriff, und der Schlüssel des Bereichs wird erneuert – neue Änderungen kann es nicht mehr lesen.`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await run(`rm:${s.id}:${userIdToRemove}`, async () => {
      const ring = await loadKeyRing(s.id);
      if (!ring) throw new Error('Der Schlüssel des Bereichs ist auf diesem Gerät nicht verfügbar.');
      await removeMemberAndRotate(s.id, userIdToRemove, ring);
    }, 'Das Entfernen hat nicht geklappt.');
  };

  const destroy = async (s: OverviewSpace) => {
    const others = members(s);
    const who = others.length ? ` Alle ${others.length === 1 ? 'weitere Person' : `${others.length} weiteren Personen`} (${others.map((m) => m.email).join(', ')}) verlieren den Zugriff.` : '';
    const size = s.usage ? ` Gelöscht werden ${formatBytes(s.usage.bytes)} verschlüsselte Daten auf dem Server.` : '';
    if (!(await confirmDialog(`${spaceLabel(s.id)} endgültig löschen?${who}${size} Notizen auf den Geräten bleiben erhalten. Das lässt sich nicht rückgängig machen.`, { confirmLabel: 'Bereich löschen', danger: true }))) return;
    await run(`del:${s.id}`, async () => {
      await deleteSpaceOnServer(s.id);
      await dropHere(s.id);
    }, 'Das Löschen hat nicht geklappt.');
  };

  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 460 }} aria-label="Bereiche und Speicher">
      <div style={{ display: 'grid', gap: 2 }} aria-label="Speicher">
        <span>
          Speicher: {data ? formatBytes(data.totalBytes) : '…'}
          <span className="mb-settings-value"> in deinen eigenen Bereichen (verschlüsselt)</span>
        </span>
        <span className="mb-settings-value">Abo: {billing ? describeBilling(billing) : '…'}</span>
      </div>
      {data?.spaces.length === 0 && <span className="mb-settings-value">Noch keine Bereiche. Einen erstellst du unter „Sync“, beitreten geht mit einem Einladungslink.</span>}
      {data?.spaces.map((s) => {
        const mine = s.owner?.userId === user.id;
        const others = members(s);
        return (
          <div key={s.id} style={{ display: 'grid', gap: 6, paddingBottom: 8 }} role="group" aria-label={spaceLabel(s.id)}>
            <span>
              {spaceLabel(s.id)}
              <span className="mb-settings-value">
                {' · '}
                {ROLE_LABEL[s.role]}
                {s.status === 'pending_key' ? ' · wartet auf Freigabe' : ''}
                {here === s.id ? ' · auf diesem Gerät verbunden' : ''}
              </span>
            </span>
            <span className="mb-settings-value">
              {mine ? `Eigener Bereich${s.usage ? ` · ${formatBytes(s.usage.bytes)} belegt` : ''}` : `Besitzer: ${s.owner?.name || s.owner?.email || 'unbekannt'}`}
              {mine && s.needsRotation ? ' · Schlüssel wird beim nächsten Online-Gang erneuert' : ''}
            </span>
            <div role="list" aria-label="Mitglieder" style={{ display: 'grid', gap: 4 }}>
              {s.members.map((m) => {
                const self = m.userId === user.id;
                return (
                  <div key={m.userId} role="listitem" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <span>
                      {m.name && m.name !== m.email ? `${m.name} · ` : ''}
                      {m.email}
                      {self ? ' (du)' : ''}
                      {m.status === 'pending_key' ? <span className="mb-settings-value"> · wartet auf Freigabe</span> : null}
                    </span>
                    {mine && m.role !== 'owner' ? (
                      <span className="mb-settings-btns" style={{ alignItems: 'center' }}>
                        <select
                          aria-label={`Rolle von ${m.email}`}
                          value={m.role}
                          disabled={!!busy}
                          onChange={(e) => void run(`role:${s.id}:${m.userId}`, () => changeRole(s.id, m.userId, e.target.value as 'editor' | 'viewer').then(() => undefined), 'Die Rolle konnte nicht geändert werden.')}
                        >
                          <option value="editor">Bearbeiten</option>
                          <option value="viewer">Nur lesen</option>
                        </select>
                        <button type="button" className="b-btn" disabled={!!busy || keyState !== 'ready'} onClick={() => void remove(s, m.userId, m.email)}>
                          {busy === `rm:${s.id}:${m.userId}` ? 'Entferne …' : 'Entfernen'}
                        </button>
                      </span>
                    ) : (
                      <span className="mb-settings-value">{ROLE_LABEL[m.role]}</span>
                    )}
                  </div>
                );
              })}
            </div>
            <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
              {mine ? (
                <button type="button" className="b-btn b-btn-danger" disabled={!!busy} onClick={() => void destroy(s)}>
                  {busy === `del:${s.id}` ? 'Lösche …' : others.length ? `Bereich löschen (${others.length} Mitglied${others.length === 1 ? '' : 'er'} betroffen) …` : 'Bereich löschen …'}
                </button>
              ) : (
                <button type="button" className="b-btn" disabled={!!busy} onClick={() => void leave(s)}>
                  {busy === `leave:${s.id}` ? 'Verlasse …' : 'Bereich verlassen …'}
                </button>
              )}
            </span>
          </div>
        );
      })}
      {mineHasMembersNeedingKeys(data) && keyState !== 'ready' && <span className="mb-settings-value">Zum Entfernen von Mitgliedern muss dieses Gerät entsperrt sein.</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

const mineHasMembersNeedingKeys = (d: Overview | null) => !!d?.spaces.some((s) => s.members.length > 1);
