// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PMNode } from '@/export/model';
import { noteExtensions } from './extensions';

/**
 * Ganze Kette: Zwischenablage (Text + HTML) → `handlePaste` → Notiz-Dokument.
 * Das verlustreiche HTML ist nachgebaut, nicht aus Craft mitgeschnitten.
 */
// jsdom kennt kein ClipboardEvent; ProseMirror legt beim Einfügen von HTML selbst eines an.
vi.stubGlobal('ClipboardEvent', class extends Event {});

// Die Schreibmarke ist nur Anzeige und braucht Animationen, die jsdom nicht kennt.
const extensions = noteExtensions.filter((e) => e.name !== 'ownCaret');

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function paste(text: string, html = '', content: object = { type: 'doc', content: [{ type: 'paragraph' }] }): PMNode[] {
  editor = new Editor({ element: document.createElement('div'), extensions, content });
  const { view } = editor;
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data: Record<string, string> = { 'text/plain': text, 'text/html': html };
  Object.assign(event, { clipboardData: { getData: (type: string) => data[type] ?? '', files: [], items: [], types: Object.keys(data) } });
  view.dom.dispatchEvent(event);
  return editor.getJSON().content as PMNode[];
}

const all = (nodes: PMNode[], type: string): PMNode[] => nodes.flatMap((n) => [...(n.type === type ? [n] : []), ...all(n.content ?? [], type)]);
const text = (n: PMNode): string => (n.type === 'hardBreak' ? '\n' : (n.text ?? (n.content ?? []).map(text).join('')));
const texts = (nodes: PMNode[], type: string) => all(nodes, type).map(text);

describe('App liefert Markdown neben verlustreichem HTML (z. B. Craft)', () => {
  it('behält Überschrift, Bild, Tabelle und Linktext', () => {
    const doc = paste(
      '# Titel\n\n![Bild.png](https://example.com/Bild%201.png)\n\n| **A** | **B** |\n| ----- | ----- |\n| 1     | 2     |\n\n[Beispiel](https://example.com/seite)',
      '<p>Titel</p><p>Bild.png</p><p><a href="https://example.com/seite">https://example.com/seite</a></p>',
    );
    expect(texts(doc, 'heading')).toEqual(['Titel']);
    expect(all(doc, 'image').map((n) => n.attrs?.src)).toEqual(['https://example.com/Bild%201.png']);
    expect(all(doc, 'tableRow')).toHaveLength(2);
    expect(all(doc, 'text').find((n) => n.marks?.some((m) => m.type === 'link'))?.text).toBe('Beispiel');
  });

  it('zählt a), b) nicht als eigene Nummern, lässt sie aber auf eigenen Zeilen', () => {
    const doc = paste(
      '1. Frage **eins**\na) rot\nb) blau\n2. Frage zwei\na) grün',
      '<ol><li>Frage <b>eins</b></li><li>a) rot</li><li>b) blau</li><li>Frage zwei</li><li>a) gr&uuml;n</li></ol>',
    );
    expect(texts(doc, 'listItem')).toEqual(['Frage eins\na) rot\nb) blau', 'Frage zwei\na) grün']);
  });

  it('behält einfache Zeilenumbrüche im Absatz', () => {
    expect(texts(paste('**Zeile** eins\nZeile zwei', '<p><b>Zeile</b> eins</p><p>Zeile zwei</p>'), 'paragraph')).toContain('Zeile eins\nZeile zwei');
  });

  it('behält Prozent- und Malzeichen in Formeln und Rechenwegen', () => {
    const doc = paste('**Rechnung**\n$x = a*100%$\ny = (a*b) / 2\nz = (a*(b+c))', '<p><b>Rechnung</b></p><p>x = a*100%</p>');
    expect(all(doc, 'mathInline').map((n) => n.attrs?.latex)).toEqual(['x = a*100\\%']);
    expect(texts(doc, 'paragraph').join('\n')).toContain('y = (a*b) / 2\nz = (a*(b+c))');
    expect(all(doc, 'text').some((n) => n.marks?.some((m) => m.type === 'italic'))).toBe(false);
  });

  it.each([
    ['nur eine Überschrift', '# Titel\n\nText', '<p>Titel</p><p><b>Text</b></p>', 'heading'],
    ['nur ein Bild', 'Siehe\n\n![Image.png](https://example.com/i)', '<p>Siehe</p><p><i>Image.png</i></p>', 'image'],
    ['nur eine Tabelle', '| a | b |\n| --- | :-: |\n| 1 | 2 |', '<p><b>a</b> b 1 2</p>', 'table'],
  ])('%s', (_name, md, html, type) => {
    expect(all(paste(md, html), type)).toHaveLength(1);
  });
});

describe('andere Quellen', () => {
  it('reines Markdown ohne HTML wird zu Blöcken', () => {
    const doc = paste('## Titel\n\n- [ ] offen\n- [x] erledigt\n\n![Bild](https://example.com/b.png)');
    expect(texts(doc, 'heading')).toEqual(['Titel']);
    expect(all(doc, 'taskItem').map((n) => n.attrs?.checked)).toEqual([false, true]);
    expect(all(doc, 'image')).toHaveLength(1);
  });

  it('Webseite: das HTML gewinnt, Formatierung bleibt', () => {
    const doc = paste('Titel\n\n- eins\n- zwei', '<h2>Titel</h2><ul><li><em>eins</em></li><li>zwei</li></ul>');
    expect(texts(doc, 'heading')).toEqual(['Titel']);
    expect(all(doc, 'text').find((n) => n.text === 'eins')?.marks?.[0].type).toBe('italic');
  });

  it('Webseite mit Markdown-Beispiel: der Code bleibt Code', () => {
    const doc = paste('# Titel\n**fett**', '<pre><code># Titel\n**fett**</code></pre>');
    expect(texts(doc, 'codeBlock')).toEqual(['# Titel\n**fett**']);
    expect(all(doc, 'heading')).toHaveLength(0);
  });

  it('Kopie aus Mitschrift: das verlustfreie HTML gewinnt', () => {
    const doc = paste('## Text-Teil', '<h2 data-pm-slice="0 0 []">HTML-Teil</h2>');
    expect(texts(doc, 'heading')).toEqual(['HTML-Teil']);
  });

  it('im Codeblock bleibt Markdown Text', () => {
    const doc = paste('# Titel', '<p><b>Titel</b></p>', { type: 'doc', content: [{ type: 'codeBlock' }] });
    expect(all(doc, 'heading')).toHaveLength(0);
    expect(texts(doc, 'codeBlock')[0]).toContain('# Titel');
  });
});
