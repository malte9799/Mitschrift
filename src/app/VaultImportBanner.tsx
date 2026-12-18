import { useVaultImportProgress } from '@/import/vaultProgress';

const fmt = (n: number) => n.toLocaleString('de-DE');

/** Kleine Anzeige unten links, solange Markdown-Dateien aus dem Ordner als Notizen übernommen werden. */
export function VaultImportBanner() {
  const p = useVaultImportProgress();
  if (!p) return null;
  const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  return (
    <div className="vault-import" role="status" aria-live="polite">
      <strong>{p.phase === 'scan' ? 'Ordner wird durchsucht …' : p.phase === 'pdf' ? 'PDF wird importiert …' : 'Markdown-Dateien werden übernommen …'}</strong>
      <span>
        {p.phase === 'scan' ? `${fmt(p.done)} Dateien gefunden` : p.phase === 'pdf' ? `Seite ${fmt(Math.min(p.done + 1, p.total))} von ${fmt(p.total)}` : `${fmt(p.done)} von ${fmt(p.total)} Notizen`}
        {p.phase === 'import' && ' – du kannst weiterarbeiten.'}
      </span>
      {p.phase !== 'scan' && (
        <div className="vault-import-bar" aria-hidden="true">
          <div style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
