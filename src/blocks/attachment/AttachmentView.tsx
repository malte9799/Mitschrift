import { useEffect, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { saveFile } from '@/platform/saveFile';
import { canOpenWithSystem, openWithSystem } from '@/platform/openFile';
import { Icon } from '@/ui/Icon';
import { FilePreview } from '@/files/FilePreview';
import { useEditable } from '@/editor/useEditable';
import {
  formatBytes,
  LARGE_FILE_WARNING_BYTES,
  previewKind,
  resolveAttachmentUrl,
  storeAttachment,
} from '@/editor/attachment/files';

export function AttachmentView({ node, editor, updateAttributes, deleteNode }: NodeViewProps) {
  const editable = useEditable(editor);
  const fileId = node.attrs.fileId as string | null;
  const name = (node.attrs.name as string | null) ?? 'Datei';
  const mimeType = (node.attrs.mimeType as string | null) ?? '';
  const size = node.attrs.size as number | null;
  const kind = previewKind(mimeType, name);
  const showPreview = node.attrs.preview !== false && !!kind;

  const [url, setUrl] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!fileId) return;
    let cancelled = false;
    void resolveAttachmentUrl(fileId, kind === 'pdf' ? 'application/pdf' : mimeType || undefined).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Typ ändert sich nur mit der Datei
  }, [fileId]);

  async function handleFile(file: File) {
    setBusy(true);
    setWarning(file.size > LARGE_FILE_WARNING_BYTES ? 'Große Datei – kann die Ladezeit dieser Notiz beeinträchtigen.' : null);
    try {
      const stored = await storeAttachment(file);
      updateAttributes({ fileId: stored.fileId, name: stored.name, mimeType: stored.mimeType, size: stored.size });
    } finally {
      setBusy(false);
    }
  }

  function pickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void handleFile(file);
    };
    input.click();
  }

  if (!fileId) {
    if (!editable) {
      return (
        <NodeViewWrapper className="b-attach-ph is-readonly" contentEditable={false}>
          <Icon name="file" /> Kein Anhang
        </NodeViewWrapper>
      );
    }
    return (
      <NodeViewWrapper contentEditable={false}>
        <div
          className={`b-attach-ph${over ? ' is-over' : ''}`}
          onDragOver={(e) => {
            if (![...e.dataTransfer.types].includes('Files')) return;
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const file = e.dataTransfer.files[0];
            if (file) void handleFile(file);
          }}
        >
          <Icon name="file" className="b-attach-ph-icon" />
          <div className="b-attach-ph-main">
            <button type="button" className="b-btn b-btn-primary" disabled={busy} onClick={pickFile}>
              <Icon name="upload" /> {busy ? 'Wird gespeichert …' : 'Datei wählen'}
            </button>
            <p className="b-attach-ph-hint">Oder eine Datei hierher ziehen.</p>
          </div>
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper className={`b-attach${showPreview ? ' has-preview' : ''}`} contentEditable={false}>
      <div className="b-attach-row">
        <Icon name="file" className="b-attach-icon" />
        <div className="b-attach-info">
          <span className="b-attach-name">{name}</span>
          <span className="b-attach-meta">
            {size != null && formatBytes(size)}
            {mimeType && ` · ${mimeType}`}
          </span>
          {warning && <span className="b-attach-warning">{warning}</span>}
        </div>
        <div className="b-attach-actions">
          {editable && kind && (
            <button
              type="button"
              className={`b-attach-btn${showPreview ? ' is-active' : ''}`}
              title={showPreview ? 'Vorschau ausblenden' : 'Vorschau zeigen'}
              aria-pressed={showPreview}
              onClick={() => updateAttributes({ preview: !showPreview })}
            >
              <Icon name="eye" />
            </button>
          )}
          {url && kind && fileId && canOpenWithSystem && (
            // In der App öffnet ein `blob:`-Link mit target=_blank nichts – dort die Datei in der Standard-App des Systems zeigen.
            <button
              type="button"
              className="b-attach-btn"
              title="Mit Standard-App öffnen"
              onClick={() => void fetch(url).then((r) => r.blob()).then((b) => openWithSystem(b, name, fileId))}
            >
              <Icon name="external" />
            </button>
          )}
          {url && kind && !canOpenWithSystem && (
            <a className="b-attach-btn" href={url} target="_blank" rel="noopener" title="In neuem Tab öffnen">
              <Icon name="external" />
            </a>
          )}
          {url && (
            <button type="button" className="b-attach-btn" title="Herunterladen" onClick={() => void fetch(url).then((r) => r.blob()).then((b) => saveFile(b, name))}>
              <Icon name="download" />
            </button>
          )}
          {editable && (
            <button type="button" className="b-attach-btn is-danger" title="Entfernen" onClick={() => deleteNode()}>
              <Icon name="trash" />
            </button>
          )}
        </div>
      </div>
      {showPreview && url && (
        <div className="b-attach-preview" data-kind={kind}>
          <FilePreview kind={kind!} url={url} name={name} />
        </div>
      )}
    </NodeViewWrapper>
  );
}
