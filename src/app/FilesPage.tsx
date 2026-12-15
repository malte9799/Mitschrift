import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { storage } from '@/storage';
import { confirmDialog, alertDialog } from '@/ui/Dialog';
import { formatBytes, previewKind } from '@/editor/attachment/files';
import { FilePreview } from '@/files/FilePreview';
import { CATEGORY_COLOR, CATEGORY_LABEL, CATEGORY_ORDER, type FileCategory } from '@/files/kinds';
import { loadFileOverview, type FileOverview, type ManagedFile } from '@/files/usage';
import { canOpenWithSystem, isMac, openWithSystem } from '@/platform/openFile';
import { builtinStorageName } from '@/platform';
import { getVaultState } from '@/storage/vault';
import { noteHref } from './noteLinks';
import type { LayoutContext } from './AppLayout';

type Sort = 'size' | 'name' | 'type' | 'used';

interface Quota {
  usage: number;
  quota: number;
}

/** Dateiverwaltung: alle hochgeladenen Dateien, wo sie benutzt werden, wie viel Platz sie brauchen – und Aufräumen. */
export function FilesPage() {
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  const [overview, setOverview] = useState<FileOverview | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<FileCategory | null>(null);
  const [sort, setSort] = useState<Sort>('size');
  const [openId, setOpenId] = useState<string | null>(null);
  const [url, setUrl] = useState<{ id: string; url: string } | null>(null);
  const vault = getVaultState();

  const load = useCallback(() => {
    void loadFileOverview().then(setOverview);
    void navigator.storage?.estimate?.().then((e) => e.quota && setQuota({ usage: e.usage ?? 0, quota: e.quota }));
  }, []);
  useEffect(load, [load]);

  // Blob-URL für die geöffnete Zeile (Vorschau/Download); wird beim Wechsel wieder freigegeben.
  useEffect(() => {
    if (!openId) return setUrl(null);
    let made: string | null = null;
    let cancelled = false;
    void storage.getFile(openId).then((blob) => {
      if (!blob || cancelled) return;
      made = URL.createObjectURL(blob);
      setUrl({ id: openId, url: made });
    });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [openId]);

  const files = overview?.files ?? [];
  const total = files.reduce((s, f) => s + f.size, 0);
  const unused = files.filter((f) => f.usedIn.length === 0);
  const unusedBytes = unused.reduce((s, f) => s + f.size, 0);

  const byCategory = useMemo(() => {
    const map = new Map<FileCategory, { size: number; count: number }>();
    for (const f of files) {
      const c = map.get(f.category) ?? { size: 0, count: 0 };
      map.set(f.category, { size: c.size + f.size, count: c.count + 1 });
    }
    return CATEGORY_ORDER.filter((c) => map.has(c)).map((c) => ({ category: c, ...map.get(c)! }));
  }, [files]);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('de');
    const list = files.filter((f) => (!category || f.category === category) && (!q || f.name.toLocaleLowerCase('de').includes(q)));
    const by: Record<Sort, (a: ManagedFile, b: ManagedFile) => number> = {
      size: (a, b) => b.size - a.size,
      name: (a, b) => a.name.localeCompare(b.name, 'de'),
      type: (a, b) => a.category.localeCompare(b.category) || b.size - a.size,
      used: (a, b) => a.usedIn.length - b.usedIn.length || b.size - a.size,
    };
    return list.sort(by[sort]);
  }, [files, query, category, sort]);

  async function remove(f: ManagedFile) {
    const note = f.usedIn.length
      ? ` Sie wird in ${f.usedIn.length === 1 ? `„${f.usedIn[0].title}“` : `${f.usedIn.length} Notizen`} verwendet – dort fehlt sie danach.`
      : '';
    if (!(await confirmDialog(`„${f.name}“ endgültig löschen?${note} Das lässt sich nicht rückgängig machen.`, { confirmLabel: 'Löschen', danger: true }))) return;
    await storage.deleteFile(f.id);
    if (openId === f.id) setOpenId(null);
    load();
  }

  async function cleanUp() {
    if (!unused.length) return;
    const ok = await confirmDialog(
      `${unused.length === 1 ? 'Eine nicht verwendete Datei' : `${unused.length} nicht verwendete Dateien`} (${formatBytes(unusedBytes)}) endgültig löschen? Sie kommen in keiner Notiz vor, auch nicht im Papierkorb. Das lässt sich nicht rückgängig machen.`,
      { confirmLabel: 'Aufräumen', danger: true },
    );
    if (!ok) return;
    for (const f of unused) await storage.deleteFile(f.id);
    load();
  }

  async function download(f: ManagedFile) {
    const blob = await storage.getFile(f.id);
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function system(f: ManagedFile, app?: string) {
    const blob = await storage.getFile(f.id);
    if (!blob) return;
    try {
      await openWithSystem(blob, f.name, f.id, app);
    } catch (e) {
      await alertDialog(`Die Datei ließ sich nicht öffnen: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const where = vault.kind === 'folder' ? `Ordner „${vault.name}“` : builtinStorageName;

  return (
    <div className="cal-screen">
      <header className="note-bar graph-bar">
        <div className="note-bar-left">
          <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
            <Icon name="menu" />
          </button>
          <h1 className="graph-title">Dateien</h1>
          {overview && <span className="graph-stats">{files.length === 1 ? '1 Datei' : `${files.length} Dateien`} · {formatBytes(total)}</span>}
        </div>
      </header>

      <main className="cal-page files-page">
        <section className="files-summary" aria-label="Speicher">
          <div className="files-tiles">
            <div className="files-tile">
              <strong>{formatBytes(total)}</strong>
              <span>Dateien · {files.length}</span>
            </div>
            <div className="files-tile">
              <strong>{overview ? formatBytes(overview.notesBytes) : '–'}</strong>
              <span>Text von {overview?.notesCount ?? 0} Notizen</span>
            </div>
            {vault.kind !== 'folder' && quota && (
              <div className="files-tile">
                <strong>
                  {formatBytes(quota.usage)} <small>von {formatBytes(quota.quota)}</small>
                </strong>
                <span>Belegt im {where}</span>
                <div className="files-meter">
                  <div style={{ width: `${Math.min(100, Math.max(1, (quota.usage / quota.quota) * 100))}%` }} />
                </div>
              </div>
            )}
            {vault.kind === 'folder' && (
              <div className="files-tile">
                <strong>{where}</strong>
                <span>Dateien liegen im Unterordner „Anhänge“</span>
              </div>
            )}
          </div>

          {total > 0 && (
            <>
              <div className="files-bar" role="img" aria-label="Speicher nach Dateityp">
                {byCategory.map((c) => (
                  <div key={c.category} style={{ flex: Math.max(c.size, total * 0.01), background: CATEGORY_COLOR[c.category] }} title={`${CATEGORY_LABEL[c.category]}: ${formatBytes(c.size)}`} />
                ))}
              </div>
              <ul className="files-legend">
                {byCategory.map((c) => (
                  <li key={c.category}>
                    <button type="button" className={category === c.category ? 'is-on' : ''} onClick={() => setCategory(category === c.category ? null : c.category)} aria-pressed={category === c.category}>
                      <i style={{ background: CATEGORY_COLOR[c.category] }} />
                      {CATEGORY_LABEL[c.category]} <small>{c.count} · {formatBytes(c.size)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <div className="files-toolbar">
          <label className="files-search">
            <Icon name="search" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Dateien suchen …" aria-label="Dateien suchen" />
          </label>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sortieren nach">
            <option value="size">Größe</option>
            <option value="name">Name</option>
            <option value="type">Typ</option>
            <option value="used">Weniger verwendet zuerst</option>
          </select>
          {unused.length > 0 && (
            <button type="button" className="b-btn" onClick={() => void cleanUp()} title="Dateien löschen, die in keiner Notiz vorkommen">
              <Icon name="trash" /> {unused.length} nicht verwendet · {formatBytes(unusedBytes)} aufräumen
            </button>
          )}
        </div>

        {overview && files.length === 0 && (
          <div className="trash-empty">
            <Icon name="file" />
            <p>Noch keine Dateien. Bilder und Anhänge, die du in Notizen einfügst, erscheinen hier.</p>
          </div>
        )}
        {overview && files.length > 0 && shown.length === 0 && <p className="trash-hint">Keine Datei passt zu Suche und Filter.</p>}

        <ul className="files-list">
          {shown.map((f) => {
            const kind = previewKind(f.mimeType, f.name);
            const open = openId === f.id;
            return (
              <li key={f.id} className={`files-item${open ? ' is-open' : ''}`}>
                <div className="files-row">
                  <i className="files-dot" style={{ background: CATEGORY_COLOR[f.category] }} title={CATEGORY_LABEL[f.category]} />
                  <div className="files-text">
                    <span className="files-name">{f.name}</span>
                    <span className="files-meta">
                      {CATEGORY_LABEL[f.category]} · {formatBytes(f.size)} ·{' '}
                      {f.usedIn.length === 0 ? (
                        <em>nicht verwendet</em>
                      ) : (
                        f.usedIn.slice(0, 3).map((n, i) => (
                          <span key={n.id}>
                            {i > 0 && ', '}
                            {n.trashed ? <span title="Im Papierkorb">{n.title} (Papierkorb)</span> : <Link to={noteHref(n.id)}>{n.title}</Link>}
                          </span>
                        ))
                      )}
                      {f.usedIn.length > 3 && ` und ${f.usedIn.length - 3} weitere`}
                    </span>
                  </div>
                  <div className="files-actions">
                    {kind && (
                      <button type="button" className={`b-attach-btn${open ? ' is-active' : ''}`} onClick={() => setOpenId(open ? null : f.id)} title={open ? 'Vorschau ausblenden' : 'Vorschau'} aria-pressed={open}>
                        <Icon name="eye" />
                      </button>
                    )}
                    {canOpenWithSystem && (
                      <>
                        {isMac && (f.category === 'pdf' || f.category === 'image') && (
                          <button type="button" className="b-attach-btn" onClick={() => void system(f, 'Preview')} title="In Vorschau öffnen">
                            <Icon name="external" />
                          </button>
                        )}
                        <button type="button" className="b-attach-btn" onClick={() => void system(f)} title="Mit Standard-App öffnen">
                          <Icon name="present" />
                        </button>
                      </>
                    )}
                    <button type="button" className="b-attach-btn" onClick={() => void download(f)} title="Herunterladen">
                      <Icon name="download" />
                    </button>
                    <button type="button" className="b-attach-btn is-danger" onClick={() => void remove(f)} title="Löschen">
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
                {open && kind && (
                  <div className="b-attach-preview" data-kind={kind}>
                    {url?.id === f.id ? <FilePreview kind={kind} url={url.url} name={f.name} /> : <p className="fp-msg">Wird geladen …</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
