import { describe, expect, it } from 'vitest';
import { escapeLoneAsterisks, escapePercent, pasteSource } from './pasteSource';

describe('pasteSource', () => {
  it('nimmt Markdown, wenn das HTML der App Bilder, Überschriften und Tabellen verliert (Craft)', () => {
    const text = '![Image.png](https://example.com/Image.png)\n\n# Titel\n\n1. Frage **eins**\na) grün';
    const html = '<p>Image.png</p><p>Titel</p><ol><li>Frage <b>eins</b></li><li>a) gr&uuml;n</li></ol>';
    expect(pasteSource(text, html)).toBe('app');
    expect(pasteSource('# Titel\n\n[Link](https://example.com)', '<p>Titel</p><a href="https://example.com">https://example.com</a>')).toBe('app');
    expect(pasteSource('| a |\n| --- |\n| 1 |', '<table><tr><td>a</td></tr></table>')).toBe('app');
  });

  it('bleibt bei gewöhnlichem Rich Text beim HTML', () => {
    expect(pasteSource('Titel\n\n1. eins\n2. zwei', '<h1>Titel</h1><ol><li>eins</li><li>zwei</li></ol>')).toBe('html');
    expect(pasteSource('Nur Text', '<p>Nur <b>Text</b></p>')).toBe('html');
  });

  it('bleibt beim HTML, wenn die Seite Markdown als Text oder Code zeigt', () => {
    expect(pasteSource('# Größe & **fett**', '<style>a{}</style><pre><span>#</span> Gr&ouml;&#xdf;e &amp; <span>**fett**</span></pre>')).toBe('html');
  });

  it('bleibt bei Kopien aus Mitschrift beim HTML', () => {
    expect(pasteSource('# Titel', '<h1 data-pm-slice="0 0 []">Titel</h1>')).toBe('html');
  });

  it('nimmt reinen Text als Markdown, auch mit strukturlosem HTML (Code-Editoren)', () => {
    expect(pasteSource('# Titel', '')).toBe('text');
    expect(pasteSource('# Titel', '<div><span># Titel</span></div>')).toBe('text');
  });
});

describe('escapeLoneAsterisks', () => {
  it('schützt einzelne Malzeichen, lässt Auszeichnung, Formeln und Code stehen', () => {
    expect(escapeLoneAsterisks('y = (a*b) / 2\nz = (a*(b+c))')).toBe('y = (a\\*b) / 2\nz = (a\\*(b+c))');
    for (const same of ['*kursiv* und **fett**', '$a*b$ und `c*d`', '* Punkt', '```\na*b\n```']) expect(escapeLoneAsterisks(same)).toBe(same);
  });
});

it('escapePercent macht aus % ein Prozentzeichen statt eines LaTeX-Kommentars', () => {
  expect(escapePercent('100% + 5\\%')).toBe('100\\% + 5\\%');
});
