/** Kleine Tiptap-JSON-Bausteine für die Debug-Dokumente in `docs/`. */
export const t = (text: string, marks?: string[]) => ({ type: 'text', text, ...(marks ? { marks: marks.map((type) => ({ type })) } : {}) });
export const p = (...content: (string | object)[]) =>
  content.length ? { type: 'paragraph', content: content.map((c) => (typeof c === 'string' ? t(c) : c)) } : { type: 'paragraph' };
export const h = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [t(text)] });
export const block = (type: string, attrs?: object, content?: object[]) => ({ type, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) });
export const li = (text: string) => ({ type: 'listItem', content: [p(text)] });
/** Dokument mit „Zum Testen: …“ oben und leerer Zeile zum Ausprobieren unten. */
export const debugPage = (howTo: string, ...content: object[]) => ({ type: 'doc', content: [p(t('Zum Testen: ', ['bold']), howTo), ...content, p()] });
