import { useEffect, useState } from 'react';
import type { PreviewKind } from '@/editor/attachment/files';
import { formatBytes } from '@/editor/attachment/files';
import { listZip, parseCsv, parseDocx, parsePptx, parseXlsx, MAX_ROWS, type DocBlock, type SheetData, type SlideData, type ZipEntry } from './office';

/** So viel Text zeigt die Vorschau von Textdateien höchstens – der Rest steckt im Download. */
const TEXT_PREVIEW_CHARS = 20_000;

type State<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: T };

/** Lädt die Datei hinter `url` und wertet sie aus; `load` bekommt den Blob. */
function useParsed<T>(url: string, load: (blob: Blob, name: string) => Promise<T>, name: string): State<T> {
  const [state, setState] = useState<State<T>>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    fetch(url)
      .then((r) => r.blob())
      .then((b) => load(b, name))
      .then((data) => !cancelled && setState({ status: 'ready', data }))
      .catch(() => !cancelled && setState({ status: 'error' }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` ist je Art konstant
  }, [url, name]);
  return state;
}

const Msg = ({ children }: { children: string }) => <p className="fp-msg">{children}</p>;

function Sheets({ url, name }: { url: string; name: string }) {
  const state = useParsed<SheetData[]>(
    url,
    async (blob, n) => (/\.xlsx?m?$/i.test(n) || blob.type.includes('spreadsheetml') ? parseXlsx(blob) : [parseCsv(await blob.text())]),
    name,
  );
  const [active, setActive] = useState(0);
  if (state.status === 'loading') return <Msg>Wird geladen …</Msg>;
  if (state.status === 'error' || !state.data.length) return <Msg>Diese Tabelle lässt sich nicht anzeigen.</Msg>;
  const sheet = state.data[Math.min(active, state.data.length - 1)];
  return (
    <div className="fp-sheet">
      {state.data.length > 1 && (
        <div className="fp-tabs" role="tablist">
          {state.data.map((s, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === active} className={i === active ? 'is-on' : ''} onClick={() => setActive(i)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="fp-scroll">
        <table>
          <tbody>
            {sheet.rows.map((row, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                {row.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.truncated && <p className="fp-note">Gekürzt: gezeigt werden die ersten {MAX_ROWS} Zeilen und 26 Spalten.</p>}
    </div>
  );
}

function Doc({ url, name }: { url: string; name: string }) {
  const state = useParsed<DocBlock[]>(url, (b) => parseDocx(b), name);
  if (state.status === 'loading') return <Msg>Wird geladen …</Msg>;
  if (state.status === 'error' || !state.data.length) return <Msg>Dieses Dokument lässt sich nicht anzeigen.</Msg>;
  return (
    <div className="fp-doc">
      {state.data.map((b, i) =>
        b.kind === 'h1' ? <h3 key={i}>{b.text}</h3> : b.kind === 'h2' || b.kind === 'h3' ? <h4 key={i}>{b.text}</h4> : b.kind === 'li' ? <p key={i} className="fp-li">{b.text}</p> : b.kind === 'row' ? <p key={i} className="fp-row">{b.text.split('\u0000').map((c, j) => <span key={j}>{c}</span>)}</p> : <p key={i}>{b.text}</p>,
      )}
      <p className="fp-note">Nur der Text – Layout und Bilder zeigt die Originaldatei.</p>
    </div>
  );
}

function Slides({ url, name }: { url: string; name: string }) {
  const state = useParsed<SlideData[]>(url, (b) => parsePptx(b), name);
  if (state.status === 'loading') return <Msg>Wird geladen …</Msg>;
  if (state.status === 'error' || !state.data.length) return <Msg>Diese Präsentation lässt sich nicht anzeigen.</Msg>;
  return (
    <div className="fp-slides">
      {state.data.map((s) => (
        <section key={s.n}>
          <span className="fp-slide-n">Folie {s.n}</span>
          {s.lines.length ? s.lines.map((l, i) => (i === 0 ? <strong key={i}>{l}</strong> : <p key={i}>{l}</p>)) : <p className="fp-empty">(kein Text)</p>}
        </section>
      ))}
    </div>
  );
}

function Archive({ url, name }: { url: string; name: string }) {
  const state = useParsed<ZipEntry[]>(url, (b) => listZip(b), name);
  if (state.status === 'loading') return <Msg>Wird geladen …</Msg>;
  if (state.status === 'error') return <Msg>Dieses Archiv lässt sich nicht anzeigen.</Msg>;
  return (
    <ul className="fp-zip">
      {state.data.map((e) => (
        <li key={e.name}>
          <span>{e.name}</span>
          <small>{formatBytes(e.size)}</small>
        </li>
      ))}
      {state.data.length >= 500 && <li className="fp-note">… und weitere Dateien</li>}
    </ul>
  );
}

function Text({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch(url)
      .then((r) => r.text())
      .then((t) => {
        if (!cancelled) setText(t.length > TEXT_PREVIEW_CHARS ? `${t.slice(0, TEXT_PREVIEW_CHARS)}\n…` : t);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);
  return <pre className="b-attach-text">{text ?? 'Wird geladen …'}</pre>;
}

/** Zeigt den Inhalt einer Datei: Browser-Formate direkt, Excel/Word/PowerPoint/ZIP als ausgelesener Inhalt. */
export function FilePreview({ kind, url, name }: { kind: PreviewKind; url: string; name: string }) {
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
      return <Text url={url} />;
    case 'sheet':
      return <Sheets url={url} name={name} />;
    case 'doc':
      return <Doc url={url} name={name} />;
    case 'slides':
      return <Slides url={url} name={name} />;
    case 'archive':
      return <Archive url={url} name={name} />;
  }
}
