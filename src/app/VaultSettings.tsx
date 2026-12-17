import { useEffect, useRef, useState } from 'react';
import { renameVault } from '@/sync';
import { imageToDataUrl, setVaultLook } from '@/storage/vaultLook';
import { useCurrentVault } from './VaultSwitcher';

/** Einstellungen → Vault → Bild: eigenes Bild statt der Feder oben in der Seitenleiste. */
export function VaultImageSetting() {
  const vault = useCurrentVault();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');

  async function pick(file: File | undefined) {
    if (!file) return;
    setError('');
    try {
      setVaultLook(vault.key, { image: await imageToDataUrl(file) });
    } catch {
      setError('Dieses Bild lässt sich nicht lesen.');
    }
  }

  return (
    <span className="st-inline st-vault-img">
      {vault.image ? <img src={vault.image} alt="" /> : <span className="side-logo" aria-hidden="true" />}
      <button type="button" className="b-btn" onClick={() => input.current?.click()}>
        {vault.image ? 'Anderes Bild …' : 'Bild wählen …'}
      </button>
      {vault.image && (
        <button type="button" className="b-btn" onClick={() => setVaultLook(vault.key, { image: undefined })}>
          Entfernen
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && <span role="alert">{error}</span>}
    </span>
  );
}

/** Einstellungen → Vault → Name. App-Speicher wird umbenannt (auch in der Cloud), ein Ordner bekommt einen Anzeigenamen. */
export function VaultNameSetting() {
  const vault = useCurrentVault();
  const current = vault.name;
  const [name, setName] = useState(current);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setName(current), [current]);

  async function save() {
    setError('');
    const clean = name.trim();
    try {
      if (vault.kind === 'folder') setVaultLook(vault.key, { name: clean === vault.defaultName ? undefined : clean });
      else if (vault.appId) {
        if (!clean) return setError('Gib dem Vault einen Namen.');
        await renameVault(vault.appId, clean);
      }
    } catch (e) {
      return setError(e instanceof Error ? e.message : 'Der Name konnte nicht gespeichert werden.');
    }
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  }

  const dirty = name.trim() !== current;
  return (
    <form
      className="st-inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) void save();
      }}
    >
      <input className="st-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={vault.defaultName} aria-label="Name des Vaults" />
      {(dirty || saved) && (
        <button type="submit" className="b-btn" disabled={!dirty}>
          {saved ? 'Gespeichert' : 'Speichern'}
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
