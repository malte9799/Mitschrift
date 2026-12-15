import { useEffect, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import {
  formatBytes,
  LARGE_FILE_WARNING_BYTES,
  previewKind,
  resolveAttachmentUrl,
  storeAttachment,
  type PreviewKind,
} from '@/editor/attachment/files';

/** So viel Text zeigt die Vorschau von Textdateien höchstens – der Rest steckt im Download. */
const TEXT_PREVIEW_CHARS = 20_000;

function AttachmentPreview({ kind, url, name }: { kind: PreviewKind; url: string; name: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== 'text') return;
    let cancelled = false;
    void fetch(url)
      .then((r) => r.text())
      .then((t) => {
        if (!cancelled) setText(t.length > TEXT_PREVIEW_CHARS ? `${t.slice(0, TEXT_PREVIEW_CHARS)}\n…` : t);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, url]);

  switch (kind) {
    case 'pdf':
      return <iframe className="b-attach-pdf" src={url} title={name} />;
    case 'image':
      return <img className="b-attach-img" src={url} alt={name} />;
    case 'video':
      return <video className="b-attach-video" src={url} controls preload="metadata" />;
    case 'audio':
      return <audio className="b-attach-audio" src={url} controls preload="metadata" />;
    case 'text':
      return <pre className="b-attach-text">{text ?? 'Wird geladen …'}</pre>;
  }
}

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
          {url && kind && (
            <a className="b-attach-btn" href={url} target="_blank" rel="noopener" title="In neuem Tab öffnen">
              <Icon name="external" />
            </a>
          )}
          {url && (
            <a className="b-attach-btn" href={url} download={name} title="Herunterladen">
              <Icon name="download" />
            </a>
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
          <AttachmentPreview kind={kind!} url={url} name={name} />
        </div>
      )}
    </NodeViewWrapper>
  );
}
