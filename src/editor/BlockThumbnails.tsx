import { useId, type ReactNode } from 'react';
import type { BlockTypeId } from './blockTypes';

/**
 * Vorschaubilder je Blocktyp für die Einfügen-Leiste: kleine Mockups des fertigen Blocks im Querformat (80 × 48).
 * Alle Bilder teilen sich wenige Klassen (Textzeilen, Flächen, Akzent – Farben in editor.css unter `.c-ba-thumb`),
 * damit sie in jedem Farbschema gleich kräftig wirken und als Familie zusammenpassen.
 */
export function BlockThumbnail({ id }: { id: BlockTypeId }) {
  const uid = useId();
  return (
    <svg viewBox="0 0 80 48" aria-hidden="true">
      {draw(id, uid)}
    </svg>
  );
}

/** Textzeile. `c`: ln = Fließtext, ls = kräftig (Titel), ac = Akzent. */
function Ln({ x, y, w, h = 3, c = 'ln' }: { x: number; y: number; w: number; h?: number; c?: string }) {
  return <rect x={x} y={y} width={w} height={h} rx={h / 2} className={c} />;
}

/** Kleines Foto (Himmel, Sonne, Hügel) – für Bild und Galerie. */
function Photo({ x, y, w, h, id, sun = true }: { x: number; y: number; w: number; h: number; id: string; sun?: boolean }) {
  return (
    <g>
      <defs>
        <clipPath id={id}>
          <rect x={x} y={y} width={w} height={h} rx="4" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect x={x} y={y} width={w} height={h} className="ph-sky" />
        {sun && <circle cx={x + w * 0.3} cy={y + h * 0.32} r={Math.min(w, h) * 0.11} className="ph-sun" />}
        <path d={`M${x} ${y + h * 0.78} L${x + w * 0.35} ${y + h * 0.45} L${x + w * 0.6} ${y + h * 0.7} L${x + w} ${y + h * 0.4} V${y + h} H${x}Z`} className="ph-back" />
        <path d={`M${x} ${y + h * 0.92} L${x + w * 0.3} ${y + h * 0.66} L${x + w * 0.7} ${y + h * 0.9} L${x + w} ${y + h * 0.72} V${y + h} H${x}Z`} className="ph-front" />
      </g>
    </g>
  );
}

/** Zwei Textblöcke mit einer Trennlinie dazwischen. */
function Divided({ children }: { children: ReactNode }) {
  return (
    <>
      <Ln x={10} y={9} w={60} />
      <Ln x={10} y={15} w={38} />
      {children}
      <Ln x={10} y={31} w={60} />
      <Ln x={10} y={37} w={46} />
    </>
  );
}

function Callout({ tone }: { tone: string }) {
  return (
    <g className={`tone-${tone}`}>
      <rect x="6" y="8" width="68" height="32" rx="5" className="tone-bg" />
      <rect x="6" y="8" width="3" height="32" rx="1.5" className="tone-fg" />
      <circle cx="17" cy="17" r="3.5" className="tone-fg" />
      <Ln x={24} y={15.5} w={26} c="tone-fg" />
      <Ln x={14} y={25} w={52} />
      <Ln x={14} y={32} w={36} />
    </g>
  );
}

function List({ marker }: { marker: (y: number, i: number) => ReactNode }) {
  return (
    <>
      {[11, 22, 33].map((y, i) => (
        <g key={y}>
          {marker(y, i)}
          <Ln x={20} y={y} w={[46, 36, 42][i]} c={i === 0 ? 'ls' : 'ln'} />
        </g>
      ))}
    </>
  );
}

function Heading({ size, lines }: { size: number; lines: number }) {
  return (
    <>
      <text x="9" y={9 + size * 0.8} className="tx" fontSize={size} fontWeight={700}>
        Titel
      </text>
      <Ln x={10} y={13 + size} w={60} />
      {lines > 1 && <Ln x={10} y={20 + size} w={44} />}
    </>
  );
}

function Table({ y = 8, h = 32, tags = false }: { y?: number; h?: number; tags?: boolean }) {
  const rows = [y + 8, y + 8 + (h - 8) / 3, y + 8 + ((h - 8) * 2) / 3];
  return (
    <>
      <rect x="6" y={y} width="68" height={h} rx="4" className="sf" />
      <path d={`M10 ${y}h60a4 4 0 0 1 4 4v4H6v-4a4 4 0 0 1 4-4z`} className="sf-2" />
      <path d={`M6 ${rows[1]}h68M6 ${rows[2]}h68M29 ${y}v${h}M52 ${y}v${h}`} className="grid" />
      <Ln x={10} y={y + 2.8} w={12} h={2.5} c="ls" />
      <Ln x={33} y={y + 2.8} w={10} h={2.5} c="ls" />
      <Ln x={56} y={y + 2.8} w={12} h={2.5} c="ls" />
      {rows.map((r, i) => (
        <g key={r}>
          <Ln x={10} y={r + (h - 8) / 6 - 1.2} w={[14, 10, 12][i]} h={2.5} />
          <Ln x={33} y={r + (h - 8) / 6 - 1.2} w={[9, 13, 8][i]} h={2.5} />
          {tags ? (
            <rect x={56} y={r + (h - 8) / 6 - 2.2} width={[12, 9, 14][i]} height={4.5} rx={2.25} className={['tag-green', 'tag-amber', 'tag-blue'][i]} />
          ) : (
            <Ln x={56} y={r + (h - 8) / 6 - 1.2} w={[11, 8, 13][i]} h={2.5} />
          )}
        </g>
      ))}
    </>
  );
}

function Columns({ n }: { n: number }) {
  const gap = 4;
  const w = (68 - gap * (n - 1)) / n;
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const x = 6 + i * (w + gap);
        return (
          <g key={i}>
            <rect x={x} y="6" width={w} height="36" rx="4" className="sf-2" />
            <Ln x={x + 4} y={11} w={w - 12} c="ls" />
            <Ln x={x + 4} y={19} w={w - 8} />
            <Ln x={x + 4} y={26} w={w - 10} />
            <Ln x={x + 4} y={33} w={w - 14} />
          </g>
        );
      })}
    </>
  );
}

function draw(id: BlockTypeId, uid: string): ReactNode {
  switch (id) {
    // ---------- Textstile ----------
    case 'paragraph':
      return [12, 20, 28, 36].map((y, i) => <Ln key={y} x={10} y={y} w={[60, 54, 58, 32][i]} />);
    case 'heading1':
      return <Heading size={17} lines={1} />;
    case 'heading2':
      return <Heading size={14} lines={2} />;
    case 'heading3':
      return <Heading size={11.5} lines={2} />;
    case 'strong':
      return [13, 22, 31].map((y, i) => <Ln key={y} x={10} y={y} w={[60, 50, 34][i]} h={4.5} c="ls" />);
    case 'caption':
      return (
        <>
          <rect x="18" y="6" width="44" height="24" rx="3" className="sf-2" />
          <Ln x={24} y={35} w={32} h={2.2} />
          <Ln x={28} y={40} w={24} h={2.2} />
        </>
      );

    // ---------- Text ----------
    case 'quote':
      return (
        <>
          <rect x="10" y="9" width="3" height="30" rx="1.5" className="ls" />
          <text x="19" y="25" className="tx-soft" fontSize="20" fontFamily="Georgia, serif">
            “
          </text>
          <Ln x={30} y={13} w={40} />
          <Ln x={30} y={21} w={36} />
          <Ln x={30} y={29} w={26} />
          <Ln x={30} y={37} w={14} h={2.5} c="ls" />
        </>
      );
    case 'code':
      return (
        <>
          <rect x="6" y="6" width="68" height="36" rx="5" className="code-bg" />
          <circle cx="11" cy="11" r="1.3" className="ln" />
          <circle cx="15" cy="11" r="1.3" className="ln" />
          <Ln x={12} y={17} w={10} c="code-pink" />
          <Ln x={24} y={17} w={16} />
          <Ln x={42} y={17} w={8} c="ac" />
          <Ln x={18} y={24} w={8} />
          <Ln x={28} y={24} w={22} c="code-green" />
          <Ln x={18} y={31} w={6} c="code-pink" />
          <Ln x={26} y={31} w={14} />
          <Ln x={12} y={37} w={4} />
        </>
      );
    case 'bulletList':
      return <List marker={(y) => <circle cx="13" cy={y + 1.5} r="2.2" className="ls" />} />;
    case 'numberedList':
      return (
        <List
          marker={(y, i) => (
            <text x="9" y={y + 3.6} className="tx-soft" fontSize="7.5" fontWeight={600}>
              {i + 1}.
            </text>
          )}
        />
      );
    case 'taskList':
      return (
        <List
          marker={(y, i) =>
            i === 0 ? (
              <g>
                <rect x="9.5" y={y - 2} width="7" height="7" rx="2" className="ac" />
                <path d={`m11.3 ${y + 1.6} 1.6 1.5 2.6-3`} className="st-on" />
              </g>
            ) : (
              <rect x="10" y={y - 1.5} width="6" height="6" rx="1.8" className="box" />
            )
          }
        />
      );
    case 'toggle':
      return (
        <>
          <path d="M9.5 11h6l-3 4z" className="ls" />
          <Ln x={20} y={11.5} w={40} c="ls" />
          <rect x="18" y="19" width="56" height="23" rx="4" className="sf-2" />
          <Ln x={23} y={24} w={42} />
          <Ln x={23} y={31} w={32} />
        </>
      );
    case 'calloutNote':
      return <Callout tone="blue" />;
    case 'calloutTip':
      return <Callout tone="green" />;
    case 'calloutImportant':
      return <Callout tone="purple" />;
    case 'calloutWarning':
      return <Callout tone="amber" />;
    case 'calloutCaution':
      return <Callout tone="red" />;
    case 'formula':
      return (
        <>
          <text x="40" y="29" textAnchor="middle" className="tx" fontSize="15" fontStyle="italic" fontFamily="'Times New Roman', Georgia, serif">
            a² + b² = c²
          </text>
          <Ln x={22} y={38} w={36} h={1.2} c="ac" />
        </>
      );
    case 'footnote':
      return (
        <>
          <Ln x={8} y={9} w={48} />
          <text x="58" y="12" className="tx-ac" fontSize="7" fontWeight={700}>
            1
          </text>
          <Ln x={8} y={16} w={60} />
          <Ln x={8} y={23} w={30} />
          <Ln x={8} y={31} w={18} h={1.2} c="ls" />
          <text x="8" y="40" className="tx-ac" fontSize="6" fontWeight={700}>
            1
          </text>
          <Ln x={13} y={36.5} w={42} h={2.5} />
        </>
      );

    // ---------- Struktur & Daten ----------
    case 'table':
      return <Table />;
    case 'collection':
      return (
        <>
          <rect x="6" y="3" width="15" height="6" rx="3" className="ac-soft" />
          <Ln x={9} y={5} w={9} h={2} c="ac" />
          <Ln x={24} y={4.5} w={10} h={3} />
          <Table y={13} h={30} tags />
        </>
      );
    case 'linkedCollection':
      return (
        <>
          <Table y={13} h={30} tags />
          <Ln x={6} y={4.5} w={22} h={3.5} c="ls" />
          <rect x="54" y="2" width="20" height="8" rx="4" className="ac-soft" />
          <path d="M60 6h8m-3-2.5L67.5 6 65 8.5" className="st-ac" />
        </>
      );
    case 'noteCollection':
      return (
        <>
          {[6, 30, 54].map((x, c) => (
            <g key={x}>
              <rect x={x} y="5" width="20" height="38" rx="4" className="sf-2" />
              <rect x={x + 3} y="8" width="8" height="3.5" rx="1.75" className={['tag-blue', 'tag-amber', 'tag-green'][c]} />
              {Array.from({ length: [2, 1, 2][c] }, (_, i) => (
                <g key={i}>
                  <rect x={x + 2.5} y={14 + i * 14} width="15" height="12" rx="2.5" className="sf" />
                  <Ln x={x + 5} y={17 + i * 14} w={9} h={2.2} c="ls" />
                  <Ln x={x + 5} y={21.5 + i * 14} w={7} h={2} />
                </g>
              ))}
            </g>
          ))}
        </>
      );
    case 'noteRow':
      return (
        <>
          <Ln x={8} y={6} w={52} />
          <rect x="6" y="15" width="68" height="18" rx="4" className="sf" />
          <path d="M12 19.5h5l3 3v6.5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1z" className="ac-soft" />
          <Ln x={25} y={20} w={28} c="ls" />
          <Ln x={25} y={26} w={18} h={2.2} />
          <path d="m66 21 3 3-3 3" className="st" />
          <Ln x={8} y={40} w={44} />
        </>
      );
    case 'noteCard':
      return (
        <>
          <rect x="18" y="3" width="44" height="42" rx="5" className="sf" />
          <path d="M23 3h34a5 5 0 0 1 5 5v9H18V8a5 5 0 0 1 5-5z" className="ac-soft" />
          <Ln x={23} y={22} w={30} c="ls" />
          <Ln x={23} y={29} w={34} h={2.4} />
          <Ln x={23} y={34} w={26} h={2.4} />
          <rect x="23" y="39" width="12" height="3" rx="1.5" className="tag-green" />
        </>
      );
    case 'columns2':
      return <Columns n={2} />;
    case 'columns3':
      return <Columns n={3} />;
    case 'toc':
      return (
        <>
          <rect x="10" y="6" width="1.5" height="36" rx=".75" className="ln" />
          <Ln x={15} y={7} w={40} c="ac" />
          <Ln x={21} y={14} w={34} />
          <Ln x={21} y={21} w={26} />
          <Ln x={15} y={28} w={44} c="ls" />
          <Ln x={21} y={35} w={30} />
          <Ln x={21} y={42} w={22} h={2.5} />
        </>
      );
    case 'dividerDots':
      return (
        <Divided>
          {[32, 40, 48].map((x) => (
            <circle key={x} cx={x} cy="24" r="1.8" className="ls" />
          ))}
        </Divided>
      );
    case 'dividerDotted':
      return (
        <Divided>
          <path d="M11 24h58" className="st dotted" />
        </Divided>
      );
    case 'divider':
      return (
        <Divided>
          <rect x="10" y="23.4" width="60" height="1.2" rx=".6" className="ls" />
        </Divided>
      );
    case 'dividerBold':
      return (
        <Divided>
          <rect x="10" y="22.5" width="60" height="3" rx="1.5" className="ls" />
        </Divided>
      );
    case 'pageBreak':
      return (
        <>
          <path d="M10 0v17a3 3 0 0 0 3 3h54a3 3 0 0 0 3-3V0z" className="sf" />
          <Ln x={16} y={5} w={44} />
          <Ln x={16} y={11} w={30} />
          <path d="M10 48V31a3 3 0 0 1 3-3h54a3 3 0 0 1 3 3v17z" className="sf" />
          <Ln x={16} y={34} w={40} c="ls" />
          <Ln x={16} y={40} w={48} />
        </>
      );

    // ---------- Medien ----------
    case 'image':
      return <Photo x={6} y={5} w={68} h={38} id={`${uid}-a`} />;
    case 'gallery':
      return (
        <>
          <Photo x={6} y={5} w={40} h={38} id={`${uid}-a`} />
          <Photo x={49} y={5} w={25} h={17.5} id={`${uid}-b`} sun={false} />
          <Photo x={49} y={25.5} w={25} h={17.5} id={`${uid}-c`} />
        </>
      );
    case 'svg':
      return (
        <>
          <path d="M14 36 26 8M66 12 54 40" className="st thin" />
          <path d="M14 36C26 8 54 40 66 12" className="st-ac thick" />
          <rect x="11" y="33" width="6" height="6" rx="1" className="node" />
          <rect x="63" y="9" width="6" height="6" rx="1" className="node" />
          <circle cx="26" cy="8" r="2.3" className="ac" />
          <circle cx="54" cy="40" r="2.3" className="ac" />
        </>
      );
    case 'attachment':
      return (
        <>
          <rect x="6" y="10" width="68" height="28" rx="5" className="sf" />
          <path d="M14 16h8l5 5v10a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V18a2 2 0 0 1 2-2z" className="ac-soft" />
          <path d="M22 16v3a2 2 0 0 0 2 2h3" className="st-ac" />
          <Ln x={32} y={18} w={22} c="ls" />
          <Ln x={32} y={25} w={14} h={2.4} />
          <path d="M65 17.5v9m-3.5-3.5 3.5 3.5 3.5-3.5M61 30.5h8" className="st-ac" />
        </>
      );

    // ---------- Diagramme ----------
    case 'steps':
      return (
        <>
          {[14, 40, 66].map((x, i) => (
            <g key={x}>
              <circle cx={x} cy="20" r="7" className={i === 0 ? 'ac' : 'node'} />
              <text x={x} y="22.6" textAnchor="middle" className={i === 0 ? 'tx-on' : 'tx-ac'} fontSize="7.5" fontWeight={700}>
                {i + 1}
              </text>
              <Ln x={x - 8} y={33} w={16} h={2.5} c="ls" />
              <Ln x={x - 6} y={38.5} w={12} h={2.2} />
            </g>
          ))}
          <path d="M23 20h8m-2.5-2.5L31 20l-2.5 2.5M49 20h8m-2.5-2.5L57 20l-2.5 2.5" className="st" />
        </>
      );
    case 'timeline':
      return (
        <>
          <path d="M6 24h68" className="st" />
          <rect x="30" y="28.5" width="30" height="5" rx="2.5" className="ac-soft" />
          {[14, 34, 58].map((x, i) => (
            <g key={x}>
              <circle cx={x} cy="24" r="3" className={i === 2 ? 'node' : 'ac'} />
              <Ln x={x - 6} y={i % 2 ? 37 : 10} w={14} h={2.5} c="ls" />
              <Ln x={x - 6} y={i % 2 ? 42 : 15} w={10} h={2.2} />
            </g>
          ))}
        </>
      );
    case 'bars':
      return (
        <>
          <path d="M8 41h64" className="st" />
          {[16, 26, 20, 32].map((h, i) => (
            <rect key={i} x={13 + i * 15} y={40 - h} width="10" height={h} rx="2" className={i === 3 ? 'ac' : 'ac-mid'} />
          ))}
        </>
      );
    case 'cycle':
      return (
        <>
          <circle cx="40" cy="24" r="14" className="st" />
          <path d="m51 13 3.3-.5-.3 3.4M29 35l-3.3.5.3-3.4" className="st" />
          {[
            [40, 10],
            [54, 24],
            [40, 38],
            [26, 24],
          ].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="4.5" className={i === 0 ? 'ac' : 'node'} />
          ))}
        </>
      );
    case 'mermaid':
      return (
        <>
          <path d="M40 15v6M22 32v-5a2 2 0 0 1 2-2h32a2 2 0 0 1 2 2v5" className="st" />
          <rect x="27" y="5" width="26" height="10" rx="3" className="ac-soft-st" />
          <Ln x={33} y={8.7} w={14} h={2.6} c="ac" />
          <rect x="9" y="32" width="26" height="10" rx="3" className="node" />
          <Ln x={15} y={35.7} w={14} h={2.6} c="ls" />
          <rect x="45" y="32" width="26" height="10" rx="3" className="node" />
          <Ln x={51} y={35.7} w={14} h={2.6} c="ls" />
        </>
      );
    case 'whiteboard':
      return (
        <>
          <rect x="6" y="4" width="68" height="40" rx="5" className="sf dots" />
          <path d="M12 34c5-12 10-15 14-7s9 9 13-5" className="st-ac thick" />
          <rect x="47" y="9" width="20" height="18" rx="2" className="sticky" transform="rotate(5 57 18)" />
          <Ln x={51} y={14} w={11} h={2.2} c="sticky-ln" />
          <Ln x={51} y={19} w={8} h={2.2} c="sticky-ln" />
          <circle cx="58" cy="36" r="4.5" className="st" />
        </>
      );
    case 'presentation':
      return (
        <>
          <rect x="14" y="4" width="52" height="30" rx="3" className="sf" />
          <rect x="14" y="4" width="52" height="30" rx="3" className="st thin" />
          <Ln x={21} y={11} w={26} h={3.4} c="ac" />
          <Ln x={21} y={18} w={34} h={2.4} c="ls" />
          <Ln x={21} y={23} w={22} h={2.4} c="ls" />
          <rect x="22" y="38" width="10" height="6" rx="1.5" className="node" />
          <rect x="35" y="38" width="10" height="6" rx="1.5" className="ac-soft-st" />
          <rect x="48" y="38" width="10" height="6" rx="1.5" className="node" />
        </>
      );
    case 'ink':
      return (
        <>
          <rect x="22" y="4" width="36" height="40" rx="3" className="sf" />
          <rect x="22" y="4" width="36" height="40" rx="3" className="st thin" />
          <Ln x={27} y={13} w={26} h={1.4} c="ls" />
          <Ln x={27} y={21} w={26} h={1.4} c="ls" />
          <Ln x={27} y={29} w={26} h={1.4} c="ls" />
          <path d="M27 24 C31 12 34 12 36 22 S42 32 46 18 S50 14 53 20" className="st" fill="none" />
        </>
      );
    case 'plot':
      return (
        <>
          <path d="M6 34h68M24 4v40" className="st thin" />
          <path d="M8 4Q24 64 40 4" className="st-ac thick" />
          <path d="M34 34c5-14 10-14 15 0s10 14 15 0 5-8 8-8" className="st-green thick" />
        </>
      );

    // ---------- Lernen ----------
    case 'flashcards':
      return (
        <>
          <rect x="24" y="5" width="40" height="27" rx="4" className="ac-soft" transform="rotate(7 44 18)" />
          <rect x="14" y="13" width="44" height="30" rx="4" className="sf" />
          <text x="36" y="33" textAnchor="middle" className="tx-ac" fontSize="16" fontWeight={700}>
            ?
          </text>
        </>
      );
    case 'quiz':
      return (
        <>
          <Ln x={8} y={5} w={44} h={3.5} c="ls" />
          {[13, 24, 35].map((y, i) => (
            <g key={y}>
              <rect x="8" y={y} width="64" height="8.5" rx="4.25" className={i === 1 ? 'ok-box' : 'sf'} />
              <circle cx="13.5" cy={y + 4.25} r="2" className={i === 1 ? 'ok' : 'box'} />
              <Ln x={19} y={y + 3} w={[30, 38, 24][i]} h={2.5} c={i === 1 ? 'ok-ln' : 'ln'} />
            </g>
          ))}
        </>
      );
    case 'matching':
      return (
        <>
          {[7, 20, 33].map((y, i) => (
            <g key={y}>
              <rect x="6" y={y} width="22" height="8" rx="4" className="sf" />
              <Ln x={10} y={y + 2.8} w={[12, 9, 14][i]} h={2.4} c="ls" />
              <rect x="52" y={y} width="22" height="8" rx="4" className="sf" />
              <Ln x={56} y={y + 2.8} w={[10, 14, 8][i]} h={2.4} />
            </g>
          ))}
          <path d="M28 11c12 0 12 26 24 26M28 24c12 0 12-13 24-13M28 37c12 0 12-13 24-13" className="st-ac" />
        </>
      );
    case 'ordering':
      return (
        <>
          {[6, 19, 32].map((y, i) => (
            <g key={y}>
              <circle cx="11" cy={y + 5} r="4" className="ac-soft" />
              <text x="11" y={y + 7.3} textAnchor="middle" className="tx-ac" fontSize="6.5" fontWeight={700}>
                {i + 1}
              </text>
              <rect x="18" y={y} width="56" height="10" rx="3" className="sf" />
              <Ln x={23} y={y + 3.7} w={[30, 22, 34][i]} h={2.6} />
              <path d={`M67 ${y + 3.5}h3M67 ${y + 6.5}h3`} className="st thin" />
            </g>
          ))}
        </>
      );
    case 'freetext':
      return (
        <>
          <Ln x={8} y={4} w={40} h={3.5} c="ls" />
          <rect x="8" y="11" width="64" height="20" rx="3.5" className="sf" />
          <Ln x={12} y={16} w={44} h={2.5} />
          <Ln x={12} y={22} w={28} h={2.5} />
          <rect x="41.5" y="20.5" width="1.2" height="5.5" rx=".6" className="ac" />
          <rect x="8" y="35" width="64" height="9" rx="4.5" className="ok-box" />
          <Ln x={13} y={38.2} w={36} h={2.6} c="ok-ln" />
        </>
      );
    case 'cloze':
      return (
        <>
          <Ln x={8} y={13} w={16} />
          <rect x="27" y="8.5" width="22" height="12" rx="3" className="gap" />
          <Ln x={31} y={13.5} w={14} h={2.4} c="ac" />
          <Ln x={52} y={13} w={20} />
          <Ln x={8} y={28} w={40} />
          <Ln x={51} y={28} w={21} />
          <Ln x={8} y={37} w={30} />
        </>
      );
    case 'glossaryList':
      return (
        <>
          {[9, 21, 33].map((y, i) => (
            <g key={y}>
              <text x="8" y={y + 5} className="tx" fontSize="7" fontWeight={700}>
                {['KI', 'API', 'PDF'][i]}
              </text>
              <Ln x={27} y={y + 1.8} w={[40, 30, 36][i]} />
            </g>
          ))}
          <path d="M8 17h64M8 29h64" className="grid" />
        </>
      );
    case 'aiAnswer':
      return (
        <>
          <Ln x={8} y={4} w={42} h={3.5} c="ls" />
          <rect x="6" y="12" width="68" height="32" rx="5" className="ac-soft" />
          <path d="m15 19 1.3 3.4 3.4 1.3-3.4 1.3L15 28.4l-1.3-3.4-3.4-1.3 3.4-1.3z" className="ac" />
          <Ln x={24} y={20} w={42} />
          <Ln x={24} y={27} w={36} />
          <Ln x={24} y={34} w={28} />
        </>
      );

    // ---------- Überarbeiten ----------
    case 'lock':
      return (
        <>
          <Ln x={10} y={10} w={58} />
          <Ln x={10} y={18} w={52} />
          <Ln x={10} y={26} w={34} />
          <path d="M56 25v-3.5a5 5 0 0 1 10 0V25" className="st-ac thick" />
          <rect x="52" y="25" width="18" height="15" rx="3.5" className="ac" />
          <circle cx="61" cy="32.5" r="2" className="on" />
        </>
      );
    case 'revision':
      return (
        <>
          <rect x="6" y="7" width="68" height="10" rx="3" className="del-box" />
          <path d="M10 12h4" className="st-red" />
          <Ln x={18} y={10.5} w={36} c="del-ln" />
          <rect x="6" y="20" width="68" height="10" rx="3" className="ok-box" />
          <path d="M10 25h4M12 23v4" className="st-green" />
          <Ln x={18} y={23.5} w={44} c="ok-ln" />
          <Ln x={18} y={37} w={40} />
        </>
      );
    default:
      return null;
  }
}
