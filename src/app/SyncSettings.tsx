import { useCallback, useEffect, useState } from 'react';
import { ApiError, SUBSCRIPTION_HINT, openKeyDialog, openLogin, useBilling, useKeyState, useSession } from '@/account';
import { useVaultState } from '@/storage/vault';
import { confirmDialog } from '@/ui/Dialog';
import { completePendingJoin, createInviteLink, createSpace, getRing, getSyncConfig, joinSpace, leaveSpace, listMySpaces, ownerDuties, parseLink, removeMember, setPendingJoin, startSync, useMyRole, useSyncGate, useSyncStatus } from '@/sync';
import { fetchMembers, memberKeyIsGenuine, type Member } from '@/sync/spaceKeys';

const ROLE_LABEL = { owner: 'Besitzer', editor: 'Bearbeiten', viewer: 'Nur lesen' } as const;

/** Mitglieder des Bereichs; lädt beim Öffnen und solange jemand auf einen Schlüssel wartet in kurzen Abständen neu. */
function useMembers(spaceId: string | undefined, enabled: boolean) {
  const [members, setMembers] = useState<Member[]>([]);
  const [forged, setForged] = useState<Set<string>>(new Set());
  const load = useCallback(async () => {
    if (!spaceId) return;
    try {
      const list = await fetchMembers(spaceId);
      setMembers(list.members);
      // Wartende, deren Nachweis nicht stimmt, kennzeichnen (nur Geräte mit Schlüssel können das prüfen).
      const ring = getRing();
      const bad = new Set<string>();
      if (ring) for (const m of list.members) if (m.status === 'pending_key' && !(await memberKeyIsGenuine(m, ring))) bad.add(m.userId);
      setForged(bad);
    } catch {
      /* offline o. Ä.: alte Liste behalten */
    }
  }, [spaceId]);
  const waiting = members.some((m) => m.status === 'pending_key');
  useEffect(() => {
    if (!enabled) return;
    void load();
    if (!waiting) return;
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [enabled, load, waiting]);
  return { members, forged, reload: load };
}

/** Einstellungen „Sync (Prototyp)“: Bereich erstellen/beitreten (mit Konto), Status, Mitglieder, Einladungen, trennen. Nur im App-/Browser-Speicher. */
export function SyncSettings() {
  const vault = useVaultState();
  const status = useSyncStatus();
  const gate = useSyncGate();
  const myRole = useMyRole();
  const keyState = useKeyState();
  const { user } = useSession();
  // Ohne Abo: keine eigenen Bereiche und kein Teilen (Mitarbeiten in eingeladenen Bereichen geht). Unbekannt (`null`) sperrt nichts, der Server entscheidet.
  const billing = useBilling(user?.id);
  const needsSub = billing !== null && !billing.active;
  const [config, setConfig] = useState(getSyncConfig);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [invite, setInvite] = useState('');
  const [mySpaces, setMySpaces] = useState<{ id: string; role: string; status: string }[]>([]);

  const spaceId = config?.spaceId;
  const role = myRole;
  const [removing, setRemoving] = useState('');
  const { members, forged, reload } = useMembers(spaceId, !!user && keyState === 'ready' && gate === 'ok');

  // Weiteres Gerät: Bereiche des Kontos anbieten, die hier noch nicht verbunden sind.
  useEffect(() => {
    if (config || !user || keyState !== 'ready') return setMySpaces([]);
    void listMySpaces().then(setMySpaces, () => setMySpaces([]));
  }, [config, user, keyState]);

  // Besitzer-Gerät: beim Öffnen wartende Mitglieder prüfen und freigeben.
  useEffect(() => {
    if (spaceId && gate === 'ok') void ownerDuties(spaceId);
  }, [spaceId, gate]);

  if (vault.kind !== 'browser') return <span className="mb-settings-value">Nur im App-Speicher verfügbar</span>;

  const reloadSoon = () => window.setTimeout(() => location.reload(), 150);
  const copy = (key: string, text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(key), window.setTimeout(() => setCopied(''), 1500)));
  /** Anmelden und Verschlüsselung klären; `true`, wenn es weitergehen kann. */
  const needKeys = (why: string) => {
    if (!user) return openLogin(why), false;
    if (keyState === 'setup') return openKeyDialog('setup', why), false;
    if (keyState !== 'ready') return openKeyDialog('unlock', why), false;
    return true;
  };

  if (!config) {
    return (
      <div style={{ display: 'grid', gap: 8, maxWidth: 460 }}>
        {needsSub && <span className="mb-settings-value" role="note">{SUBSCRIPTION_HINT}</span>}
        <div className="mb-settings-btns" style={{ flexWrap: 'wrap', gap: 8 }}>
          {!needsSub && (
          <button
            type="button"
            className="b-btn"
            onClick={() => {
              if (!needKeys('Melde dich an und richte die Verschlüsselung ein, um einen Sync-Bereich zu erstellen.')) return;
              setError('');
              createSpace().then(
                (c) => (setConfig(c), reloadSoon()),
                (e) => setError(e instanceof ApiError ? e.message : 'Der Bereich konnte nicht erstellt werden.'),
              );
            }}
          >
            {user ? 'Bereich erstellen' : 'Anmelden und Bereich erstellen'}
          </button>
          )}
          <input
            value={input}
            onChange={(e) => (setInput(e.target.value), setError(''))}
            placeholder="Link zum Beitreten einfügen"
            aria-label="Einladungslink"
            style={{ minWidth: 220 }}
          />
          <button
            type="button"
            className="b-btn"
            disabled={!input.trim()}
            onClick={() => {
              const link = parseLink(input);
              if (!link) return setError('Der Link ist ungültig.');
              setPendingJoin(link);
              void completePendingJoin().then((r) => {
                if (r.kind === 'needs-login') openLogin('Melde dich an, um dem Bereich beizutreten.');
                else if (r.kind === 'needs-keys') needKeys('Zum Beitreten brauchst du die Verschlüsselung.');
                else if (r.kind === 'error') setError(r.message);
                else if (r.kind === 'joined') (setConfig(getSyncConfig()), reloadSoon());
              });
            }}
          >
            Beitreten
          </button>
        </div>
        {mySpaces.length > 0 && (
          <div style={{ display: 'grid', gap: 6 }}>
            <span className="mb-settings-value">Deine Bereiche (Schlüssel kommen verschlüsselt vom Server):</span>
            {mySpaces.map((s) => (
              <span key={s.id} className="mb-settings-btns" style={{ alignItems: 'center' }}>
                <span>
                  Bereich {s.id.slice(0, 6)}… · {ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}
                  {s.status === 'pending_key' ? ' · wartet auf Freigabe' : ''}
                </span>
                <button type="button" className="b-btn" onClick={() => (joinSpace(s.id), setConfig(getSyncConfig()), void startSync(), reloadSoon())}>
                  Auf diesem Gerät verbinden
                </button>
              </span>
            ))}
          </div>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
    );
  }

  const pending = status.pending ? ` · ${status.pending} ausstehende Änderungen` : '';
  const text =
    gate === 'signed-out'
      ? 'Nicht angemeldet – bitte anmelden, um zu synchronisieren.'
      : gate === 'locked'
      ? 'Gesperrt – dieses Gerät braucht den Schlüssel deines Kontos, bevor der Sync läuft.'
      : gate === 'waiting'
      ? 'Warte auf Freigabe durch ein Gerät des Besitzers. Das geht automatisch, sobald eines online ist.'
      : gate === 'removed'
      ? 'Kein Zugriff auf diesen Bereich: Du bist kein Mitglied (mehr), oder der Bereich wurde gelöscht.'
      : gate === 'error'
      ? 'Die Schlüssel des Bereichs konnten nicht geladen werden.'
      : status.paused
      ? role === 'owner'
        ? 'Sync pausiert – dein Abo ist abgelaufen. Lesen geht weiter, deine Änderungen bleiben auf diesem Gerät und gehen raus, sobald du wieder ein Abo hast.'
        : 'Sync pausiert – Abo des Besitzers abgelaufen. Lesen geht weiter, deine Änderungen bleiben auf diesem Gerät und gehen raus, sobald es weitergeht.'
      : status.seeding
      ? `Lade Notizen hoch … ${status.seeding.done} / ${status.seeding.total}`
      : status.conn === 'online'
      ? status.pending
        ? `Verbunden${pending}`
        : 'Verbunden · alles synchron'
      : status.conn === 'connecting'
      ? 'Verbinde …'
      : status.conn === 'denied'
      ? status.denied === 401
        ? 'Nicht angemeldet – bitte anmelden, um zu synchronisieren.'
        : 'Kein Zugriff auf diesen Bereich: Du bist kein Mitglied (mehr), oder der Bereich wurde gelöscht.'
      : `Offline${pending}`;

  return (
    <div style={{ display: 'grid', gap: 8, maxWidth: 460 }}>
      <span role="status">{text}</span>
      {(gate === 'signed-out' || (status.conn === 'denied' && status.denied === 401)) && (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
            Anmelden
          </button>
        </span>
      )}
      {gate === 'locked' && (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-primary" onClick={() => needKeys('Entsperre dieses Gerät, damit der Sync starten kann.')}>
            Entsperren
          </button>
        </span>
      )}
      {role && <span className="mb-settings-value">Deine Rolle: {ROLE_LABEL[role]}</span>}

      {members.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }} role="list" aria-label="Mitglieder">
          <span className="mb-settings-value">Mitglieder:</span>
          {members.map((m) => (
            <div key={m.userId} role="listitem" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
              <span>
                {m.email}
                <span className="mb-settings-value">
                  {' · '}
                  {ROLE_LABEL[m.role]}
                  {m.status === 'pending_key' ? (forged.has(m.userId) ? ' · Nachweis ungültig' : ' · Schlüssel ausstehend') : ''}
                </span>
              </span>
              {role === 'owner' && m.role !== 'owner' && (
                <button
                  type="button"
                  className="b-btn"
                  disabled={!!removing}
                  onClick={async () => {
                    if (!(await confirmDialog(`${m.email} aus dem Bereich entfernen? Das Mitglied verliert sofort den Zugriff, und der Schlüssel des Bereichs wird erneuert – neue Änderungen kann es nicht mehr lesen.`, { confirmLabel: 'Entfernen', danger: true }))) return;
                    setRemoving(m.userId);
                    setError('');
                    try {
                      await removeMember(config.spaceId, m.userId);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : 'Das Entfernen hat nicht geklappt.');
                    }
                    setRemoving('');
                    void reload();
                  }}
                >
                  {removing === m.userId ? 'Entferne …' : 'Entfernen'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <span className="mb-settings-value">Auf deinen anderen Geräten: anmelden, entsperren und diesen Bereich unter „Sync“ verbinden. Der Schlüssel kommt verschlüsselt vom Server.</span>
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        <button
          type="button"
          className="b-btn"
          onClick={() => {
            if (!confirm('Sync auf diesem Gerät trennen? Die Notizen bleiben hier erhalten.')) return;
            void leaveSpace().then(() => (setConfig(null), reloadSoon()));
          }}
        >
          Sync trennen
        </button>
      </span>
      {role === 'owner' && gate === 'ok' && needsSub && <span className="mb-settings-value" role="note">{SUBSCRIPTION_HINT}</span>}
      {role === 'owner' && gate === 'ok' && !needsSub && (
        <>
          <span className="mb-settings-value">Andere einladen (Link gilt einmal, 7 Tage, enthält keinen Schlüssel):</span>
          <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
            <select aria-label="Rolle der Einladung" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}>
              <option value="editor">Bearbeiten</option>
              <option value="viewer">Nur lesen</option>
            </select>
            <button
              type="button"
              className="b-btn"
              onClick={() =>
                void createInviteLink(config, inviteRole).then(
                  (l) => (setInvite(l), setError('')),
                  (e) => setError(e instanceof ApiError ? e.message : 'Die Einladung konnte nicht erstellt werden.'),
                )
              }
            >
              Einladungslink erstellen
            </button>
          </span>
          {invite && (
            <>
              <input readOnly value={invite} aria-label="Einladungslink" onFocus={(e) => e.currentTarget.select()} />
              <span className="mb-settings-btns">
                <button type="button" className="b-btn" onClick={() => copy('invite', invite)}>
                  {copied === 'invite' ? 'Kopiert' : 'Einladung kopieren'}
                </button>
              </span>
            </>
          )}
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
