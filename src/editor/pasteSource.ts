/** Entscheidet beim Einfügen zwischen Text- und HTML-Teil der Zwischenablage. Reine Textfunktionen, ohne DOM. */

/** Zeilen, die fast nur in Markdown vorkommen (Überschrift, Liste, Zitat, Code-Zaun, Tabelle, Toggle …). */
const MD_LINE = /^(<details>|#{1,6}\s|\s*[-*+]\s+\[[ xX]\]\s|\s*[-*+]\s|\s*\d+[.)]\s|>\s?|```|~~~|\|.*\|\s*$|(-{3,}|\*{3,}|_{3,})\s*$|\[\^[^\]]+\]:)/m;
/** Inline-Markdown: **fett**, `code`, [Link](url), ![Bild](url), $Formel$, [^Fußnote]. */
const MD_INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|!?\[[^\]\n]*\]\([^)\s]+\)|\$[^\s$](?:[^$\n]*?[^\s$\\])?\$|\[\^[^\]\n]+\])/;

/** Eindeutige Markdown-Syntax, die in gerendertem HTML als Zeichen verschwindet. */
const MD_SOURCE = /^#{1,6}[ \t]+\S.*$|^\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$|\*\*[^*\n]+\*\*|!?\[[^\]\n]*\]\([^)\s]+\)/gm;

function looksLikeMarkdown(text: string) {
  return MD_LINE.test(text) || MD_INLINE.test(text);
}

/** Echte Rich-Text-Quellen (Webseite, Word, andere Notiz-Apps) bringen Struktur-Tags mit. */
function htmlHasStructure(html: string) {
  return /<(h[1-6]|ul|ol|li|table|pre|blockquote|strong|b|em|i|a|img)[\s>]/i.test(html);
}

/** Nur sichtbare ASCII-Zeichen: Umlaute stehen im HTML mal direkt, mal als Entity, Leerraum ist beliebig. */
const ascii = (s: string) => s.replace(/[^\x21-\x7e]/g, '');

function visibleText(html: string) {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return ascii(
    html
      .replace(/<!--[\s\S]*?-->|<(style|script|title)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (_m, hex?: string, dec?: string, name?: string) => {
        if (name) return named[name.toLowerCase()] ?? '';
        const code = hex ? parseInt(hex, 16) : Number(dec);
        return code < 128 ? String.fromCharCode(code) : '';
      }),
  );
}

/**
 * - `html`: den HTML-Teil nehmen (bzw. reinen Text ohne Markdown).
 * - `text`: Markdown aus reinem Text.
 * - `app`: Eine App liefert Markdown *neben* HTML (z. B. Craft, dessen HTML Bilder, Überschriften und Tabellen verliert).
 *   Erkennbar daran, dass Markdown-Zeichen im Text stehen, die im HTML nicht zu sehen sind. Zeigt eine Webseite
 *   Markdown nur als Text oder Code, stehen sie in beidem – dann bleibt es beim HTML.
 */
export function pasteSource(text: string, html: string): 'html' | 'text' | 'app' {
  if (!looksLikeMarkdown(text)) return 'html';
  if (!html || !htmlHasStructure(html)) return 'text';
  // Aus Mitschrift (oder einem anderen ProseMirror-Editor): das HTML ist verlustfrei.
  if (html.includes('data-pm-slice')) return 'html';
  const visible = visibleText(html);
  const marks = text.match(MD_SOURCE) ?? [];
  return marks.some((m) => !visible.includes(ascii(m))) ? 'app' : 'html';
}

/**
 * In Notiz-Apps ist jede Zeile ein eigener Block. Ein einzelnes Malzeichen (`a*b`) darf deshalb nicht mit dem der
 * nächsten Zeile zu Kursivschrift verschmelzen.
 */
export function escapeLoneAsterisks(md: string) {
  let inFence = false;
  return md
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      // Formeln, Code und Links (ungerade Stellen) bleiben unangetastet.
      const parts = line.split(/(\$[^$\n]+\$|`[^`\n]+`|!?\[[^\]\n]*\]\([^)\s]+\))/);
      const plain = parts.filter((_, i) => i % 2 === 0).join('').replace(/^\s*\*\s/, '').replace(/\*\*|\\\*/g, '');
      if ((plain.match(/\*/g) ?? []).length % 2 === 0) return line;
      return parts.map((s, i) => (i % 2 ? s : s.replace(/(?<=[\p{L}\p{N})])\*(?=[\p{L}\p{N}(])/gu, '\\*'))).join('');
    })
    .join('\n');
}

/** `%` beginnt in LaTeX einen Kommentar – in einzeiligen Formeln ist praktisch immer das Prozentzeichen gemeint. */
export const escapePercent = (latex: string) => latex.replace(/(?<!\\)%/g, '\\%');
