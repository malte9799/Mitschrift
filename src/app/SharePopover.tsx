import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Popover } from '@/blocks/collection/Popover';
import { Icon, type IconName } from '@/ui/Icon';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { ApiError, SUBSCRIPTION_HINT, openKeyDialog, openLogin, useBilling, useKeyState, useSession } from '@/account';
import { betaEnabled } from '@/sync/beta';
import { entryAccess, type MemberRole, type ShareAccess, type ShareEntry } from '@/sync/share';
import { KeyChangedError, createShare, inviteByEmail, loadMembers, removeMember, setAccess, setMemberRole, shareUrl, stopShare, trustInviteeKey, useItemShare, useVaultShares, type MembersResponse } from '@/sync/sharing';
import { exportFormats, exportNote, type ExportFormat } from '@/export';
import { storage, type Note } from '@/storage';
import { transferNote } from '@/storage/transfer';
import { notifyNotesChanged, useNotes } from '@/hooks/useNotes';
import { getActiveNote } from './activeNote';
import { transferTargets } from './transferTargets';
import '@/styles/share.css';

type Tab = 'share' | 'export' | 'transfer';

/**
 * „Teilen“-Popover einer Notiz: Teilen (Personen und Link), Exportieren, Transferieren (in einen anderen Vault).
 * Der Reiter „Teilen“ gibt es nur mit dem Schalter „Sync (experimentell)“; Exportieren und Transferieren gehen immer.
 */
export function SharePopover({ anchor, note, onClose }: { anchor: HTMLElement; note: Note; onClose: () => void }) {
  const beta = betaEnabled();
  const [tab, setTab] = useState<Tab>(beta ? 'share' : 'export');
  const tabs: { id: Tab; label: string }[] = [...(beta ? [{ id: 'share' as const, label: 'Teilen' }] : []), { id: 'export', label: 'Exportieren' }, { id: 'transfer', label: 'Transferieren' }];
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" label="Teilen, exportieren, transferieren" className="sp-pop">
      <div
        className="sp-tabs"
        role="tablist"
        aria-label="Teilen, exportieren, transferieren"
        onKeyDown={(e) => {
          const i = tabs.findIndex((t) => t.id === tab);
          const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : -1;
          if (next < 0) return;
          e.preventDefault();
          setTab(tabs[next].id);
          document.getElementById(`sp-tab-${tabs[next].id}`)?.focus();
        }}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`sp-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="sp-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? 'active' : ''}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="sp-panel" role="tabpanel" aria-labelledby={`sp-tab-${tab}`}>
        {tab === 'share' && <ShareTab note={note} onClose={onClose} />}
        {tab === 'export' && <ExportTab note={note} onClose={onClose} />}
        {tab === 'transfer' && <TransferTab note={note} onClose={onClose} />}
      </div>
    </Popover>
  );
}

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

// ---- Teilen ------------------------------------------------------------------------------------------------------------------

const ACCESS_LABEL: Record<ShareAccess, string> = {
  invited: 'Nur eingeladene Personen',
  link_read: 'Jeder mit dem Link kann lesen',
  link_edit: 'Jeder mit dem Link kann bearbeiten',
};
const ROLE_LABEL: Record<MemberRole, string> = { viewer: 'Kann lesen', editor: 'Kann bearbeiten' };

function ShareTab({ note, onClose }: { note: Note; onClose: () => void }) {
  const navigate = useNavigate();
  const { user } = useSession();
  const keys = useKeyState();
  const billing = useBilling(user?.id);
  const { own, via } = useItemShare(note.id);
  const notes = useNotes();
  const hasKids = !!notes?.some((n) => n.parentId === note.id);
  const [kind, setKind] = useState<'note' | 'folder'>('note');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!user)
    return (
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="lock" /> Melde dich an, um zu teilen
        </h3>
        <p className="sp-sub">Mit einem Mitschrift-Konto lädst du Personen ein und teilst Notizen Ende-zu-Ende-verschlüsselt. Exportieren und Transferieren gehen auch ohne Konto.</p>
        <button type="button" className="b-btn b-btn-primary" onClick={() => (onClose(), openLogin())}>
          Anmelden
        </button>
      </div>
    );
  if (keys !== 'ready')
    return (
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="lock" /> Schlüssel entsperren
        </h3>
        <p className="sp-sub">Zum Teilen braucht Mitschrift deinen Konto-Schlüssel – so bleibt alles verschlüsselt.</p>
        <button type="button" className="b-btn b-btn-primary" onClick={() => (onClose(), openKeyDialog(keys === 'setup' ? 'setup' : 'unlock', 'Zum Teilen brauchst du deinen Konto-Schlüssel.'))}>
          Schlüssel entsperren
        </button>
      </div>
    );

  if (via && !own)
    return (
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="folder" /> Über einen Ordner geteilt
        </h3>
        <p className="sp-sub">Diese Notiz ist Teil des geteilten Ordners „{via.title || 'Ohne Titel'}“. Personen und Zugriff verwaltest du dort.</p>
        <button type="button" className="b-btn" onClick={() => (onClose(), navigate(`/n/${via.entry.noteId}`))}>
          Ordner öffnen
        </button>
      </div>
    );

  if (!own) {
    const noSub = billing !== null && !billing.active;
    return (
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="group" /> Mit anderen teilen
        </h3>
        <p className="sp-sub">Lade Personen per E-Mail ein, zum Lesen oder gemeinsamen Schreiben. Wer eingeladen wird, braucht nur ein kostenloses Konto.</p>
        {hasKids && (
          <div className="sp-seg" role="radiogroup" aria-label="Was teilen?">
            <button type="button" role="radio" aria-checked={kind === 'note'} className={kind === 'note' ? 'on' : ''} onClick={() => setKind('note')}>
              Nur diese Notiz
            </button>
            <button type="button" role="radio" aria-checked={kind === 'folder'} className={kind === 'folder' ? 'on' : ''} onClick={() => setKind('folder')}>
              Mit allen Unterseiten
            </button>
          </div>
        )}
        {noSub && <p className="sp-note is-error">{SUBSCRIPTION_HINT}</p>}
        {error && (
          <p className="sp-note is-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="b-btn b-btn-primary"
          disabled={busy || noSub}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await createShare(note.id, hasKids ? kind : 'note');
            } catch (e) {
              setError(e instanceof ApiError && e.status === 403 ? SUBSCRIPTION_HINT : errText(e, 'Das Teilen ließ sich nicht einrichten.'));
            } finally {
              setBusy(false);
            }
          }}
        >
          Teilen starten
        </button>
        <HowLink navigate={navigate} onClose={onClose} />
      </div>
    );
  }
  return <Manage shareId={own.shareId} kind={own.entry.kind ?? 'note'} onClose={onClose} />;
}

function HowLink({ navigate, onClose }: { navigate: (to: string) => void; onClose: () => void }) {
  return (
    <button type="button" className="sp-how" onClick={() => (onClose(), navigate('/handbuch/teilen'))}>
      <Icon name="external" /> Wie funktioniert das Teilen?
    </button>
  );
}

function Manage({ shareId, kind, onClose }: { shareId: string; kind: 'note' | 'folder'; onClose: () => void }) {
  const navigate = useNavigate();
  const own = useItemShareById(shareId);
  const [data, setData] = useState<MembersResponse | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('viewer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [copied, setCopied] = useState(false);

  const reload = () => loadMembers(shareId).then(setData, (e) => setError(errText(e, 'Die Personen ließen sich nicht laden.')));
  useEffect(() => void reload(), [shareId]);

  async function run(fn: () => Promise<void>, ok = '') {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      try {
        await fn();
      } catch (e) {
        if (!(e instanceof KeyChangedError)) throw e;
        const sure = await confirmDialog(
          `${e.message}\n\nDer Schlüssel dieser Person hat sich geändert. Das ist normal, wenn sie ein neues Konto angelegt oder ihren Schlüssel verloren hat. Es kann aber auch bedeuten, dass jemand versucht, mitzulesen. Frage die Person über einen anderen Weg, zum Beispiel per Telefon, bevor du dem neuen Schlüssel vertraust.`,
          { confirmLabel: 'Neuem Schlüssel vertrauen', danger: true },
        );
        if (!sure) return;
        trustInviteeKey(e.email, e.publicKey);
        await fn();
      }
      if (ok) setInfo(ok);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? SUBSCRIPTION_HINT : errText(e, 'Das ging leider nicht.'));
    } finally {
      setBusy(false);
      void reload();
    }
  }

  const invite = () => {
    const v = email.trim();
    if (!v) return;
    void run(async () => {
      const r = await inviteByEmail(shareId, v, role);
      setEmail('');
      setInfo(r.status === 'active' ? 'Eingeladen. Die Notiz erscheint bei der Person unter „Mit mir geteilt“.' : 'Eingeladen. Die Person hat noch kein Konto und bekommt eine E-Mail, in der steht, wie es weitergeht.');
    });
  };

  const access = data?.access ?? (own ? entryAccess(own) : 'invited');
  return (
    <>
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="group" /> Lade jemanden ein
        </h3>
        <p className="sp-sub">{kind === 'folder' ? 'Der ganze Ordner mit allen Unterseiten, auch späteren.' : 'Die eingeladene Person braucht nur ein kostenloses Konto.'}</p>
        <div className="sp-invite">
          <input
            className="sp-input"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="E-Mail-Adresse hinzufügen"
            aria-label="E-Mail-Adresse der Person"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && invite()}
          />
          <select className="sp-select" aria-label="Rolle" value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
            <option value="viewer">{ROLE_LABEL.viewer}</option>
            <option value="editor">{ROLE_LABEL.editor}</option>
          </select>
          <button type="button" className="b-btn b-btn-primary" disabled={busy || !email.trim()} onClick={invite}>
            Einladen
          </button>
        </div>
        {(data?.members.length ?? 0) > 0 && (
          <ul className="sp-people">
            {data!.members.map((m) => (
              <li key={m.email}>
                <span className="sp-avatar" aria-hidden="true">
                  {(m.name || m.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="sp-who">
                  <strong>{m.name || m.email}</strong>
                  <small>
                    {m.name ? m.email : ''}
                    {m.status === 'pending' ? `${m.name ? ' · ' : ''}Einladung ausstehend` : ''}
                  </small>
                </span>
                <select className="sp-select" aria-label={`Rolle von ${m.email}`} value={m.role} disabled={busy} onChange={(e) => void run(() => setMemberRole(shareId, m.email, e.target.value as MemberRole) as Promise<void>)}>
                  <option value="viewer">{ROLE_LABEL.viewer}</option>
                  <option value="editor">{ROLE_LABEL.editor}</option>
                </select>
                <button
                  type="button"
                  className="sp-x"
                  disabled={busy}
                  aria-label={`${m.email} entfernen`}
                  title="Entfernen"
                  onClick={async () => {
                    if (!(await confirmDialog(`${m.name || m.email} entfernen? Der Zugriff endet sofort. Mitschrift erneuert dabei den Schlüssel – der bisherige Link funktioniert danach nicht mehr, du bekommst einen neuen.`, { confirmLabel: 'Entfernen', danger: true }))) return;
                    void run(() => removeMember(shareId, m.email), 'Entfernt. Der Schlüssel ist erneuert – der alte Link funktioniert nicht mehr.');
                  }}
                >
                  <Icon name="x" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="sp-card">
        <div className="sp-linkrow">
          <select className="sp-select sp-grow" aria-label="Zugriff per Link" value={access} disabled={busy || !own} onChange={(e) => void run(() => setAccess(shareId, e.target.value as ShareAccess))}>
            {(Object.keys(ACCESS_LABEL) as ShareAccess[]).map((a) => (
              <option key={a} value={a}>
                {ACCESS_LABEL[a]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="b-btn b-btn-primary"
            disabled={!own}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(shareUrl(shareId, own!));
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                setError('Kopieren ging nicht – erlaube den Zugriff auf die Zwischenablage.');
              }
            }}
          >
            {copied ? 'Kopiert' : 'Link kopieren'}
          </button>
        </div>
        <HowLink navigate={navigate} onClose={onClose} />
      </div>
      {info && <p className="sp-note">{info}</p>}
      {error && (
        <p className="sp-note is-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="sp-stop"
        disabled={busy}
        onClick={async () => {
          if (!(await confirmDialog('Teilen beenden? Alle Einladungen und Links enden sofort. Deine Notiz bleibt unverändert.', { confirmLabel: 'Teilen beenden', danger: true }))) return;
          void run(() => stopShare(shareId));
        }}
      >
        Teilen beenden
      </button>
    </>
  );
}

function useItemShareById(shareId: string): ShareEntry | null {
  return useVaultShares().find((i) => i.shareId === shareId)?.entry ?? null;
}

// ---- Exportieren -------------------------------------------------------------------------------------------------------------

const FORMAT_ICON: Record<ExportFormat, IconName> = { pdf: 'file', md: 'note', html: 'globe', txt: 'paragraph', rtf: 'bars' };

function ExportTab({ note, onClose }: { note: Note; onClose: () => void }) {
  function run(format: ExportFormat) {
    onClose();
    const active = getActiveNote();
    exportNote(note, format, active && active.note.id === note.id ? active.editor?.getJSON() : undefined).catch((err) => {
      console.error(err);
      void alertDialog(`Export fehlgeschlagen${err instanceof Error && err.message ? `: ${err.message}` : '.'} Versuch es noch einmal oder wähle ein anderes Format.`);
    });
  }
  return (
    <div className="b-pop-list">
      {exportFormats.map((f) => (
        <button key={f.format} type="button" className="b-pop-item" onClick={() => run(f.format)}>
          <Icon name={FORMAT_ICON[f.format]} className="b-pop-icon" /> {f.label.replace(' …', '')}
        </button>
      ))}
    </div>
  );
}

// ---- Transferieren -----------------------------------------------------------------------------------------------------------

function TransferTab({ note, onClose }: { note: Note; onClose: () => void }) {
  const navigate = useNavigate();
  const targets = useRef(transferTargets()).current;
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const { own } = useItemShare(note.id);

  if (!targets.length)
    return (
      <div className="sp-card">
        <h3 className="sp-h">
          <Icon name="swap" /> In einen anderen Vault
        </h3>
        <p className="sp-sub">Auf diesem Gerät gibt es keinen weiteren Vault. Lege im Vault-Wechsler einen an, dann kannst du Notizen hierhin kopieren oder verschieben.</p>
      </div>
    );

  async function go(mode: 'copy' | 'move') {
    const target = targets.find((t) => t.id === targetId);
    if (!target) return;
    if (mode === 'move' && own && !(await confirmDialog('Diese Notiz ist geteilt. Beim Verschieben endet das Teilen. Trotzdem verschieben?', { confirmLabel: 'Verschieben', danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await transferNote(storage, await target.open(), note.id, mode);
      if (mode === 'move') {
        let stopErr = '';
        if (own) await stopShare(own.shareId).catch((e) => void (stopErr = errText(e, 'Unbekannter Fehler')));
        notifyNotesChanged();
        if (stopErr) await alertDialog(`Verschoben, aber das Teilen ließ sich nicht beenden: ${stopErr}. Beende es im Original unter „Teilen“.`);
        onClose();
        navigate('/');
        return;
      }
      setMsg({ text: `${r.notes === 1 ? 'Die Notiz' : `${r.notes} Notizen`} in „${target.name}“ kopiert.` });
    } catch (e) {
      setMsg({ text: errText(e, 'Das Übertragen hat nicht geklappt.'), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sp-card">
      <h3 className="sp-h">
        <Icon name="swap" /> In einen anderen Vault
      </h3>
      <p className="sp-sub">Die Notiz kommt mit allen Unterseiten, Tags und Dateien. Im Ziel bekommt sie neue Adressen. Verschieben legt das Original in den Papierkorb.</p>
      <select className="sp-select sp-full" aria-label="Ziel-Vault" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
        {targets.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <div className="sp-btns">
        <button type="button" className="b-btn" disabled={busy} onClick={() => void go('copy')}>
          <Icon name="copy" /> Kopieren
        </button>
        <button type="button" className="b-btn" disabled={busy} onClick={() => void go('move')}>
          <Icon name="swap" /> Verschieben
        </button>
      </div>
      {msg && (
        <p className={`sp-note${msg.error ? ' is-error' : ''}`} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
