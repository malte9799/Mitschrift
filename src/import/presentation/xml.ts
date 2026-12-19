/**
 * Winziger XML-Parser (ohne DOMParser, läuft in Browser, Tauri und Node-Tests).
 * Namen bleiben mit Präfix erhalten („a:off“, „text:p“). Reicht für OOXML und ODF.
 */
export interface XEl {
  name: string;
  attrs: Record<string, string>;
  /** Alle Kindknoten in Reihenfolge: Elemente und Text. */
  nodes: (XEl | string)[];
  /** Nur die Kindelemente. */
  children: XEl[];
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.includes('&')
    ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
        if (e[0] === '#') {
          const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          try {
            return String.fromCodePoint(code);
          } catch {
            return m;
          }
        }
        return ENT[e] ?? m;
      })
    : s;

export function parseXml(src: string): XEl {
  const root: XEl = { name: '#root', attrs: {}, nodes: [], children: [] };
  const stack: XEl[] = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  const top = () => stack[stack.length - 1];
  const addText = (t: string) => {
    if (t) top().nodes.push(t);
  };
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) addText(m[1]);
    else if (m[6] !== undefined) addText(decode(m[6]));
    else if (m[3]) {
      if (m[2]) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const attrs: Record<string, string> = {};
      const are = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      while ((a = are.exec(m[4]))) attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
      const el: XEl = { name: m[3], attrs, nodes: [], children: [] };
      top().nodes.push(el);
      top().children.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  return root.children[0] ?? root;
}

/** Erstes Kindelement mit diesem Namen. */
export const kid = (el: XEl | undefined, name: string): XEl | undefined => el?.children.find((c) => c.name === name);
/** Alle Kindelemente mit diesem Namen. */
export const kids = (el: XEl | undefined, name: string): XEl[] => el?.children.filter((c) => c.name === name) ?? [];
/** Pfad aus Kindnamen („p:cSld/p:spTree“). */
export function path(el: XEl | undefined, p: string): XEl | undefined {
  let cur = el;
  for (const part of p.split('/')) cur = kid(cur, part);
  return cur;
}
/** Alle Nachfahren (Tiefensuche) mit diesem Namen. */
export function descendants(el: XEl | undefined, name: string, out: XEl[] = []): XEl[] {
  for (const c of el?.children ?? []) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}
/** Gesamter Text unterhalb eines Elements. */
export function textOf(el: XEl | string | undefined): string {
  if (el === undefined) return '';
  if (typeof el === 'string') return el;
  return el.nodes.map(textOf).join('');
}
