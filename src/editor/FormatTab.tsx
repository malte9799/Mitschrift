import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import { Icon, type IconName } from '@/ui/Icon';
import { prepareBlockInsert, formatChain } from './BlockSelection';
import { HIGHLIGHTS, TEXT_COLORS, colorOf, highlightOf, sameColor } from './highlight';

interface FormatTabProps {
  editor: Editor;
}

interface FormatItem {
  label: string;
  /** Inhalt des Knopfs: ein Icon oder ein typografisches Zeichen, das die Wirkung selbst zeigt. */
  face: IconName | { glyph: ReactNode; className: string };
  active: (e: Editor) => boolean;
  disabled?: (e: Editor) => boolean;
  run: (e: Editor) => void;
}

interface StyleItem {
  label: string;
  title: string;
  className: string;
  active: (e: Editor) => boolean;
  run: (e: Editor) => void;
}

const glyph = (g: ReactNode, className: string) => ({ glyph: g, className });

const paragraphStyles: StyleItem[][] = [
  [1, 2, 3].map((level) => ({
    label: `H${level}`,
    title: `Überschrift ${level}`,
    className: `is-h${level}`,
    active: (e: Editor) => e.isActive('heading', { level }),
    run: (e: Editor) => formatChain(e).setHeading({ level: level as 1 | 2 | 3 }).run(),
  })),
  [
    {
      label: 'Text',
      title: 'Normaler Text',
      className: 'is-body',
      active: (e) => e.isActive('paragraph', { variant: null }),
      run: (e) => formatChain(e).setTextVariant(null).run(),
    },
    {
      // Absatzstil „strong“: größer und fett – heißt hier „Betont“, damit er nicht mit dem Fett-Knopf darunter verwechselt wird.
      label: 'Betont',
      title: 'Betonter Absatz (größer und fett)',
      className: 'is-strong',
      active: (e) => e.isActive('paragraph', { variant: 'strong' }),
      run: (e) => formatChain(e).setTextVariant('strong').run(),
    },
    {
      label: 'Beschriftung',
      title: 'Kleine Beschriftung',
      className: 'is-caption',
      active: (e) => e.isActive('paragraph', { variant: 'caption' }),
      run: (e) => formatChain(e).setTextVariant('caption').run(),
    },
  ],
];

const markRows: FormatItem[][] = [
  [
    { label: 'Fett (⌘B)', face: glyph('B', 'g-bold'), active: (e) => e.isActive('bold'), run: (e) => formatChain(e).toggleBold().run() },
    { label: 'Kursiv (⌘I)', face: glyph('I', 'g-italic'), active: (e) => e.isActive('italic'), run: (e) => formatChain(e).toggleItalic().run() },
    { label: 'Unterstrichen (⌘U)', face: glyph('U', 'g-underline'), active: (e) => e.isActive('underline'), run: (e) => formatChain(e).toggleUnderline().run() },
    { label: 'Durchgestrichen', face: glyph('S', 'g-strike'), active: (e) => e.isActive('strike'), run: (e) => formatChain(e).toggleStrike().run() },
  ],
  [
    { label: 'Code', face: 'code', active: (e) => e.isActive('code'), run: (e) => formatChain(e).toggleCode().run() },
    { label: 'Taste', face: 'kbd', active: (e) => e.isActive('kbd'), run: (e) => formatChain(e).toggleKbd().run() },
    {
      label: 'Tiefgestellt',
      face: glyph(<>x<sub>2</sub></>, 'g-script'),
      active: (e) => e.isActive('subscript'),
      run: (e) => formatChain(e).toggleSubscript().run(),
    },
    {
      label: 'Hochgestellt',
      face: glyph(<>x<sup>2</sup></>, 'g-script'),
      active: (e) => e.isActive('superscript'),
      run: (e) => formatChain(e).toggleSuperscript().run(),
    },
    { label: 'Als Lücke (⇧⌘L)', face: 'cloze', active: (e) => e.isActive('cloze'), run: (e) => formatChain(e).toggleCloze().run() },
  ],
];

const listItemType = (e: Editor) => (e.isActive('taskItem') ? 'taskItem' : 'listItem');

const lists: FormatItem[] = [
  { label: 'Aufzählung', face: 'list', active: (e) => e.isActive('bulletList'), run: (e) => formatChain(e).toggleBulletList().run() },
  { label: 'Nummerierte Liste', face: 'listOrdered', active: (e) => e.isActive('orderedList'), run: (e) => formatChain(e).toggleOrderedList().run() },
  { label: 'Checkliste', face: 'checkbox', active: (e) => e.isActive('taskList'), run: (e) => formatChain(e).toggleTaskList().run() },
  {
    label: 'Aufklappen',
    face: 'toggle',
    active: (e) => e.isActive('toggleBlock'),
    run: (e) => {
      // Schon in einem Aufklapp-Block: ausschalten statt einen weiteren hineinzusetzen.
      if (e.isActive('toggleBlock')) return void e.chain().focus().unwrapToggle().run();
      // Bei Block-Auswahl hinter den markierten Blöcken einfügen statt sie zu ersetzen.
      prepareBlockInsert(e);
      e.chain().focus().insertToggle().run();
    },
  },
  { label: 'Zitat', face: 'quote', active: (e) => e.isActive('blockquote'), run: (e) => formatChain(e).toggleBlockquote().run() },
];

const indent: FormatItem[] = [
  {
    label: 'Ausrücken',
    face: 'outdent',
    active: () => false,
    disabled: (e) => !e.can().liftListItem(listItemType(e)),
    run: (e) => formatChain(e).liftListItem(listItemType(e)).run(),
  },
  {
    label: 'Einrücken',
    face: 'indent',
    active: () => false,
    disabled: (e) => !e.can().sinkListItem(listItemType(e)),
    run: (e) => formatChain(e).sinkListItem(listItemType(e)).run(),
  },
];

const aligns: FormatItem[] = (
  [
    ['left', 'alignLeft', 'Linksbündig'],
    ['center', 'alignCenter', 'Zentriert'],
    ['right', 'alignRight', 'Rechtsbündig'],
    ['justify', 'alignJustify', 'Blocksatz'],
  ] as const
).map(([align, icon, label]) => ({
  label,
  face: icon,
  active: (e) =>
    e.isActive({ textAlign: align }) ||
    (align === 'left' && !e.getAttributes('paragraph').textAlign && !e.getAttributes('heading').textAlign),
  run: (e) => (align === 'left' ? formatChain(e).unsetTextAlign().run() : formatChain(e).setTextAlign(align).run()),
}));

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

function Segment({ items, editor }: { items: FormatItem[]; editor: Editor }) {
  return (
    <div className="c-format-seg">
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className={item.active(editor) ? 'active' : ''}
          disabled={item.disabled?.(editor)}
          aria-label={item.label}
          aria-pressed={item.active(editor)}
          title={item.label}
          onMouseDown={keepFocus}
          onClick={() => item.run(editor)}
        >
          {typeof item.face === 'string' ? <Icon name={item.face} /> : <span className={`c-format-glyph ${item.face.className}`}>{item.face.glyph}</span>}
        </button>
      ))}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="c-format-section">
      <div className="c-format-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Format-Tab: Absatzstil, Auszeichnungen, Listen & Ausrichtung, Textfarbe und Marker für die aktuelle Auswahl. */
export function FormatTab({ editor }: FormatTabProps) {
  const color = colorOf(editor);
  const marker = highlightOf(editor);
  const isCustom = !!color && !color.startsWith('linear-gradient') && !TEXT_COLORS.some((c) => sameColor(c.value, color));

  // Wie in der Text-Toolbar, aber über formatChain – so wirkt es auch auf markierte Blöcke.
  const setColor = (value: string | null) => formatChain(editor).setMark('textStyle', { color: value, gradient: null }).removeEmptyTextStyle().run();
  const setMarker = (value: string | null) =>
    value ? formatChain(editor).setMark('highlight', { color: value }).run() : formatChain(editor).unsetMark('highlight').run();
  const clear = () => formatChain(editor).unsetAllMarks().run();

  return (
    <div className="c-format-tab">
      <Section title="Absatzstil">
        <div className="c-format-styles">
          {paragraphStyles.flat().map((item) => (
            <button
              key={item.label}
              type="button"
              className={`${item.className}${item.active(editor) ? ' active' : ''}`}
              aria-pressed={item.active(editor)}
              title={item.title}
              onMouseDown={keepFocus}
              onClick={() => item.run(editor)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </Section>

      <Section
        title="Text"
        action={
          <button type="button" className="c-format-clear" title="Fett, Farbe, Marker usw. entfernen" onMouseDown={keepFocus} onClick={clear}>
            <Icon name="x" />
            Formatierung entfernen
          </button>
        }
      >
        <div className="c-format-rows">
          {markRows.map((row, i) => (
            <Segment key={i} items={row} editor={editor} />
          ))}
        </div>
      </Section>

      <Section title="Absatz">
        <div className="c-format-rows">
          <Segment items={lists} editor={editor} />
          <div className="c-format-split">
            <Segment items={indent} editor={editor} />
            <Segment items={aligns} editor={editor} />
          </div>
        </div>
      </Section>

      <Section title="Textfarbe">
        <div className="c-format-swatches">
          <button
            type="button"
            className={`c-format-swatch is-default${!color ? ' active' : ''}`}
            aria-label="Standardfarbe"
            title="Standardfarbe"
            onMouseDown={keepFocus}
            onClick={() => setColor(null)}
          />
          {TEXT_COLORS.map((c) => (
            <button
              key={c.label}
              type="button"
              className={`c-format-swatch${sameColor(c.value, color) ? ' active' : ''}`}
              style={{ background: c.swatch }}
              aria-label={c.label}
              title={c.label}
              onMouseDown={keepFocus}
              onClick={() => setColor(c.value)}
            />
          ))}
          <label className={`c-format-swatch is-picker${isCustom ? ' active' : ''}`} title="Eigene Farbe" style={isCustom ? { background: color } : undefined}>
            <input type="color" aria-label="Eigene Farbe" value={isCustom ? color : '#5B5BD6'} onChange={(e) => setColor(e.target.value)} />
          </label>
        </div>
      </Section>

      <Section title="Marker">
        <div className="c-format-markers">
          <button
            type="button"
            className={`c-format-marker is-none${!marker ? ' active' : ''}`}
            aria-label="Kein Marker"
            title="Kein Marker"
            onMouseDown={keepFocus}
            onClick={() => setMarker(null)}
          >
            A
          </button>
          {HIGHLIGHTS.map((h) => (
            <button
              key={h.label}
              type="button"
              className={`c-format-marker${sameColor(h.value, marker) ? ' active' : ''}`}
              style={{ background: h.value }}
              aria-label={`Marker ${h.label}`}
              title={`Marker ${h.label} (⇧⌘H)`}
              onMouseDown={keepFocus}
              onClick={() => setMarker(h.value)}
            >
              A
            </button>
          ))}
        </div>
      </Section>
    </div>
  );
}
