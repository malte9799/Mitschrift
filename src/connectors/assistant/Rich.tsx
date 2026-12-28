/**
 * Antworten des Assistenten anzeigen: Markdown → Notiz-Blöcke (über den normalen Import) → React.
 * Bewusst ohne `innerHTML`: In der App kann Skript im Fenster an den Schlüsselbund.
 */
import type { ReactNode } from 'react';
import type { PMNode } from '@/export/model';
import { NAVIGATE_EVENT } from '@/app/noteLinks';
import { openExternal } from '@/platform/openExternal';

function Link({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith('/') && !href.startsWith('//')) {
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: href }));
        }}
      >
        {children}
      </a>
    );
  }
  if (/^https?:\/\//i.test(href)) {
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          void openExternal(href);
        }}
      >
        {children}
      </a>
    );
  }
  return <>{children}</>;
}

function inline(n: PMNode, key: number): ReactNode {
  if (n.type === 'hardBreak') return <br key={key} />;
  if (n.type !== 'text') return n.text ?? (n.attrs?.latex as string | undefined) ?? (n.content ? n.content.map(inline) : null);
  let out: ReactNode = n.text ?? '';
  for (const m of n.marks ?? []) {
    if (m.type === 'bold') out = <strong>{out}</strong>;
    else if (m.type === 'italic') out = <em>{out}</em>;
    else if (m.type === 'strike') out = <s>{out}</s>;
    else if (m.type === 'code') out = <code>{out}</code>;
    else if (m.type === 'link' && typeof m.attrs?.href === 'string') out = <Link href={m.attrs.href}>{out}</Link>;
  }
  return <span key={key}>{out}</span>;
}

const kids = (n: PMNode) => (n.content ?? []).map(block);
const text = (n: PMNode): string => (n.text ?? '') + (n.content ?? []).map(text).join('');

function block(n: PMNode, key: number): ReactNode {
  switch (n.type) {
    case 'paragraph':
      return <p key={key}>{(n.content ?? []).map(inline)}</p>;
    case 'heading':
      return Number(n.attrs?.level) <= 2 ? <h3 key={key}>{(n.content ?? []).map(inline)}</h3> : <h4 key={key}>{(n.content ?? []).map(inline)}</h4>;
    case 'bulletList':
      return <ul key={key}>{kids(n)}</ul>;
    case 'orderedList':
      return <ol key={key} start={Number(n.attrs?.start ?? 1)}>{kids(n)}</ol>;
    case 'taskList':
      return <ul key={key} className="as-tasks">{kids(n)}</ul>;
    case 'listItem':
      return <li key={key}>{kids(n)}</li>;
    case 'taskItem':
      return (
        <li key={key}>
          <input type="checkbox" checked={!!n.attrs?.checked} readOnly tabIndex={-1} aria-hidden="true" />
          <div>{kids(n)}</div>
        </li>
      );
    case 'blockquote':
    case 'callout':
      return <blockquote key={key}>{kids(n)}</blockquote>;
    case 'codeBlock':
    case 'mathBlock':
    case 'mermaid':
      return (
        <pre key={key}>
          <code>{text(n) || String(n.attrs?.latex ?? n.attrs?.code ?? '')}</code>
        </pre>
      );
    case 'horizontalRule':
      return <hr key={key} />;
    case 'table':
      return (
        <div key={key} className="as-table">
          <table>
            <tbody>{kids(n)}</tbody>
          </table>
        </div>
      );
    case 'tableRow':
      return <tr key={key}>{kids(n)}</tr>;
    case 'tableHeader':
      return <th key={key} colSpan={n.attrs?.colspan ?? 1} rowSpan={n.attrs?.rowspan ?? 1}>{kids(n)}</th>;
    case 'tableCell':
      return <td key={key} colSpan={n.attrs?.colspan ?? 1} rowSpan={n.attrs?.rowspan ?? 1}>{kids(n)}</td>;
    default:
      return n.content ? <div key={key}>{kids(n)}</div> : null;
  }
}

export function Rich({ nodes }: { nodes: PMNode[] }) {
  return <div className="as-rich">{nodes.map(block)}</div>;
}
