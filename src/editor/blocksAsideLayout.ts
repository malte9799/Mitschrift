import type { BlockTypeId } from './blockTypes';

/**
 * Aufbau des „Einfügen“-Tabs der rechten Seitenleiste. Reine Darstellungsschicht über `blockTypes`:
 * Kategorien und Blocktypen bleiben unverändert (Menüleiste, Befehlspalette und „/“-Menü hängen daran).
 *
 * Eine Kachel mit einer Variante ist eine halbe Karte. Eine Familie (z. B. die fünf Hinweisfarben) wird eine
 * breite Karte mit je einer anklickbaren Mini-Vorschau pro Variante – so ist jede Variante sichtbar und
 * einen Klick entfernt, ohne dass die Leiste zum Katalog wird. Reihenfolge: Einzelkarten möglichst paarweise,
 * eine übrig gebliebene wird automatisch breit.
 */
export interface AsideVariant {
  id: BlockTypeId;
  /** Kurzname unter der Mini-Vorschau (nur bei Familien mit mehreren Varianten). */
  chip: string;
}

export interface AsideTile {
  /** Anzeigename der Kachel. */
  label: string;
  /** Kurze Erklärung als Tooltip. */
  hint: string;
  /** Erste Variante = Klick auf die Kachel selbst. Mehrere = Schalter unter der Kachel. */
  variants: AsideVariant[];
}

export interface AsideGroup {
  id: string;
  label: string;
  tiles: AsideTile[];
}

const one = (id: BlockTypeId): AsideVariant[] => [{ id, chip: '' }];

export const asideGroups: AsideGroup[] = [
  {
    id: 'text',
    label: 'Text',
    tiles: [
      {
        label: 'Liste',
        hint: 'Punkte, Nummern, Aufgaben, Toggle',
        variants: [
          { id: 'bulletList', chip: 'Punkte' },
          { id: 'numberedList', chip: 'Nummern' },
          { id: 'taskList', chip: 'Aufgaben' },
          { id: 'toggle', chip: 'Toggle' },
        ],
      },
      { label: 'Zitat', hint: 'Zitat mit Linie am Rand', variants: one('quote') },
      { label: 'Code', hint: 'Codeblock mit Syntax-Hervorhebung', variants: one('code') },
      {
        label: 'Hinweisbox',
        hint: 'Farbiger Kasten für Wichtiges',
        variants: [
          { id: 'calloutNote', chip: 'Hinweis' },
          { id: 'calloutTip', chip: 'Tipp' },
          { id: 'calloutImportant', chip: 'Wichtig' },
          { id: 'calloutWarning', chip: 'Warnung' },
          { id: 'calloutCaution', chip: 'Vorsicht' },
        ],
      },
      { label: 'Formel', hint: 'Mathematische Formel (LaTeX)', variants: one('formula') },
      { label: 'Fußnote', hint: 'Anmerkung am Seitenende', variants: one('footnote') },
    ],
  },
  {
    id: 'struktur',
    label: 'Struktur & Daten',
    tiles: [
      { label: 'Tabelle', hint: 'Einfache Tabelle', variants: one('table') },
      { label: 'Inhalt', hint: 'Inhaltsverzeichnis aus den Überschriften', variants: one('toc') },
      {
        label: 'Datenbank',
        hint: 'Felder, Filter und Ansichten',
        variants: [
          { id: 'collection', chip: 'Neu' },
          { id: 'linkedCollection', chip: 'Verknüpft' },
          { id: 'noteCollection', chip: 'Notizen' },
        ],
      },
      {
        label: 'Notiz-Verweis',
        hint: 'Andere Notiz als Zeile oder Karte',
        variants: [
          { id: 'noteRow', chip: 'Zeile' },
          { id: 'noteCard', chip: 'Karte' },
        ],
      },
      {
        label: 'Spalten',
        hint: 'Inhalte nebeneinander',
        variants: [
          { id: 'columns2', chip: '2 Spalten' },
          { id: 'columns3', chip: '3 Spalten' },
        ],
      },
      {
        label: 'Trennlinie',
        hint: 'Linie, Punkte oder Seitenumbruch',
        variants: [
          { id: 'divider', chip: 'Linie' },
          { id: 'dividerBold', chip: 'Fett' },
          { id: 'dividerDotted', chip: 'Dünn' },
          { id: 'dividerDots', chip: 'Punkte' },
          { id: 'pageBreak', chip: 'Seite' },
        ],
      },
    ],
  },
  {
    id: 'medien',
    label: 'Medien',
    tiles: [
      { label: 'Bild', hint: 'Hochladen, hineinziehen oder Link einfügen', variants: one('image') },
      { label: 'Galerie', hint: 'Mehrere Bilder als Raster oder Karussell', variants: one('gallery') },
      { label: 'SVG-Grafik', hint: 'Vektorgrafik aus SVG-Code', variants: one('svg') },
      { label: 'Datei-Anhang', hint: 'Datei an die Notiz hängen', variants: one('attachment') },
    ],
  },
  {
    id: 'diagramme',
    label: 'Diagramme',
    tiles: [
      {
        label: 'Diagramm',
        hint: 'Schnelle Diagramme ohne Code',
        variants: [
          { id: 'steps', chip: 'Ablauf' },
          { id: 'timeline', chip: 'Zeitstrahl' },
          { id: 'bars', chip: 'Balken' },
          { id: 'cycle', chip: 'Kreislauf' },
        ],
      },
      { label: 'Mermaid', hint: 'Flussdiagramm aus Text', variants: one('mermaid') },
      { label: 'Whiteboard', hint: 'Freihand zeichnen und skizzieren', variants: one('whiteboard') },
      { label: 'Präsentation', hint: 'Folien wie in Keynote, mit Vorführen', variants: one('presentation') },
      { label: 'Handschrift', hint: 'Mit Stift schreiben, Seiten mit Linien oder Karos', variants: one('ink') },
      { label: 'Funktionsplot', hint: 'Funktionen im Koordinatensystem', variants: one('plot') },
    ],
  },
  {
    id: 'lernen',
    label: 'Lernen',
    tiles: [
      { label: 'Karteikarten', hint: 'Karten zum Abfragen', variants: one('flashcards') },
      { label: 'Quiz', hint: 'Multiple-Choice-Frage', variants: one('quiz') },
      {
        label: 'Aufgabe',
        hint: 'Weitere Aufgaben für Prüfungen',
        variants: [
          { id: 'matching', chip: 'Zuordnen' },
          { id: 'ordering', chip: 'Reihenfolge' },
          { id: 'freetext', chip: 'Freitext' },
        ],
      },
      { label: 'Lücke', hint: 'Lückentext', variants: one('cloze') },
      { label: 'Abkürzungen', hint: 'Abkürzungsverzeichnis', variants: one('glossaryList') },
      { label: 'Frage beantworten', hint: 'KI beantwortet eine Frage an der Cursor-Position', variants: one('aiAnswer') },
    ],
  },
  {
    id: 'ueberarbeiten',
    label: 'Überarbeiten',
    tiles: [
      { label: 'Sperren', hint: 'Auswahl festhalten', variants: one('lock') },
      { label: 'Korrektur', hint: 'Änderungen gegenüber einem Stand zeigen', variants: one('revision') },
    ],
  },
];

/** Blocktypen, die bewusst nicht als Kachel erscheinen (Textstile gibt es im Format-Tab). Per Suche bleiben sie auffindbar. */
export const asideExcluded: BlockTypeId[] = ['heading1', 'heading2', 'heading3', 'strong', 'paragraph', 'caption'];
