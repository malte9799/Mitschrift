/**
 * Illustrationen des Handbuchs: kleine SVG-Skizzen aus Tokens, damit sie in jedem Farbschema passen.
 * `covers` bebildern Kapitel (Karte auf der Startseite und Kopfbild), `figures` erklären etwas im Text.
 * Der Ton (`--tone`) kommt vom Abschnitt, der Hintergrund vom umgebenden Element.
 */
import type { ReactNode } from 'react';

// ---------- Bausteine ----------

/** Blatt bzw. Fenster. */
const Paper = ({ x, y, w, h, r = 8 }: { x: number; y: number; w: number; h: number; r?: number }) => <rect className="a-paper" x={x} y={y} width={w} height={h} rx={r} />;
/** Angedeutete Textzeile. */
const Line = ({ x, y, w, h = 5, c = 'a-line' }: { x: number; y: number; w: number; h?: number; c?: string }) => <rect className={c} x={x} y={y} width={w} height={h} rx={h / 2} />;
const Box = ({ x, y, w, h, r = 4, c = 'a-soft' }: { x: number; y: number; w: number; h: number; r?: number; c?: string }) => <rect className={c} x={x} y={y} width={w} height={h} rx={r} />;
const Dot = ({ x, y, r = 4, c = 'a-tone' }: { x: number; y: number; r?: number; c?: string }) => <circle className={c} cx={x} cy={y} r={r} />;
const Path = ({ d, c = 'a-stroke' }: { d: string; c?: string }) => <path className={c} d={d} />;
const Txt = ({ x, y, children, c = 'a-text', size = 11, anchor = 'middle' }: { x: number; y: number; children: ReactNode; c?: string; size?: number; anchor?: 'start' | 'middle' | 'end' }) => (
  <text className={c} x={x} y={y} fontSize={size} textAnchor={anchor}>
    {children}
  </text>
);
const Check = ({ x, y, on }: { x: number; y: number; on?: boolean }) => (
  <>
    <rect className={on ? 'a-tone' : 'a-paper'} x={x} y={y} width={11} height={11} rx={3} />
    {on && <path className="a-tick" d={`M${x + 2.5} ${y + 5.8}l2.2 2.2 4-4.4`} />}
  </>
);
const Lines = ({ x, y, widths, gap = 11 }: { x: number; y: number; widths: number[]; gap?: number }) => (
  <>
    {widths.map((w, i) => (
      <Line key={i} x={x} y={y + i * gap} w={w} />
    ))}
  </>
);
/** App-Fenster mit Seitenleiste. */
const Window = ({ children }: { children?: ReactNode }) => (
  <>
    <Paper x={40} y={24} w={240} h={132} r={10} />
    <Path d="M40 44h240M104 44v112" c="a-rule" />
    <Dot x={52} y={34} r={3} c="a-red" />
    <Dot x={62} y={34} r={3} c="a-amber" />
    <Dot x={72} y={34} r={3} c="a-green" />
    <Box x={48} y={52} w={48} h={12} />
    <Lines x={52} y={72} widths={[36, 42, 30, 40, 34]} gap={14} />
    {children}
  </>
);

// ---------- Kapitelbilder (320 × 180) ----------

export const covers = {
  start: (
    <Window>
      <Line x={120} y={56} w={80} h={9} c="a-ink" />
      <Lines x={120} y={74} widths={[140, 128, 136]} />
      <Box x={120} y={112} w={66} h={32} r={6} />
      <Box x={194} y={112} w={66} h={32} r={6} />
    </Window>
  ),
  write: (
    <>
      <Paper x={64} y={22} w={192} h={136} />
      <Line x={82} y={40} w={96} h={11} c="a-ink" />
      <Lines x={82} y={64} widths={[150, 132]} />
      <Box x={116} y={82} w={70} h={13} />
      <Lines x={82} y={86} widths={[28, 0]} />
      <Line x={82} y={106} w={144} />
      <Line x={82} y={120} w={74} />
      <rect className="a-tone" x={162} y={115} width={2} height={15} />
      <Paper x={172} y={126} w={104} h={28} r={14} />
      <Txt x={190} y={145} size={13} c="a-text a-bold">B</Txt>
      <Txt x={214} y={145} size={13} c="a-text a-italic">I</Txt>
      <Txt x={236} y={145} size={13} c="a-text a-under">U</Txt>
      <Dot x={258} y={140} r={6} />
    </>
  ),
  blocks: (
    <>
      <Paper x={66} y={24} w={188} h={30} />
      <Line x={90} y={36} w={90} h={7} c="a-ink" />
      <Paper x={66} y={62} w={188} h={42} />
      <Check x={90} y={70} on />
      <Line x={108} y={73} w={96} />
      <Check x={90} y={86} />
      <Line x={108} y={89} w={72} />
      <Paper x={82} y={114} w={188} h={42} />
      <Box x={106} y={123} w={44} h={24} />
      <Box x={156} y={123} w={44} h={24} />
      <Box x={206} y={123} w={44} h={24} c="a-tone" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <Dot x={74} y={34 + i * 6} r={1.6} c="a-line" />
          <Dot x={80} y={34 + i * 6} r={1.6} c="a-line" />
        </g>
      ))}
    </>
  ),
  text: (
    <>
      <Paper x={70} y={22} w={180} h={136} />
      <Line x={86} y={38} w={80} h={10} c="a-ink" />
      {[60, 76, 92].map((y, i) => (
        <g key={y}>
          <Dot x={90} y={y + 2.5} r={2.5} />
          <Line x={100} y={y} w={[110, 90, 120][i]} />
        </g>
      ))}
      <Box x={86} y={108} w={148} h={36} r={6} />
      <Box x={86} y={108} w={4} h={36} r={2} c="a-tone" />
      <Lines x={100} y={118} widths={[116, 88]} gap={13} />
    </>
  ),
  cards: (
    <>
      <g transform="rotate(-8 120 92)">
        <Paper x={56} y={52} w={128} h={84} />
      </g>
      <g transform="rotate(6 190 92)">
        <Paper x={134} y={46} w={132} h={88} />
        <Txt x={200} y={96} size={30} c="a-accent a-bold">?</Txt>
      </g>
      <Paper x={82} y={66} w={132} h={86} />
      <Txt x={148} y={100} size={13} c="a-text a-bold">Ballhausschwur</Txt>
      <Box x={106} y={112} w={84} h={18} r={9} />
      <Line x={120} y={118.5} w={56} c="a-tone" />
    </>
  ),
  diagram: (
    <>
      <Paper x={36} y={30} w={72} h={30} />
      <Paper x={124} y={30} w={72} h={30} />
      <Box x={212} y={30} w={72} h={30} r={8} c="a-tone" />
      <Path d="M108 45h14M196 45h14M117 41l5 4-5 4M205 41l5 4-5 4" />
      <Paper x={36} y={74} w={118} h={84} />
      {[26, 48, 34, 60].map((h, i) => (
        <Box key={i} x={52 + i * 24} y={146 - h} w={14} h={h} r={3} c={i === 3 ? 'a-tone' : 'a-soft'} />
      ))}
      <Paper x={166} y={74} w={118} h={84} />
      <Path d="M180 144C196 144 198 92 214 92S232 134 246 126s14-30 26-36" />
      <Path d="M178 148h96M178 148V86" c="a-rule" />
    </>
  ),
  table: (
    <>
      <Paper x={44} y={32} w={232} h={116} />
      <Box x={44} y={32} w={232} h={26} r={8} />
      <Path d="M44 58h232M44 88h232M44 118h232M122 32v116M200 32v116" c="a-rule" />
      {[68, 98, 128].map((y, i) => (
        <g key={y}>
          <Line x={56} y={y + 2} w={50} />
          <Box x={134} y={y - 1} w={[46, 36, 52][i]} h={12} r={6} c={i === 1 ? 'a-soft' : 'a-tone'} />
          <Check x={212} y={y - 1} on={i !== 2} />
        </g>
      ))}
      <Line x={56} y={43} w={38} h={6} c="a-ink" />
      <Line x={134} y={43} w={34} h={6} c="a-ink" />
      <Line x={212} y={43} w={44} h={6} c="a-ink" />
    </>
  ),
  media: (
    <>
      <Paper x={40} y={28} w={150} h={112} />
      <Box x={50} y={38} w={130} h={80} r={5} />
      <Dot x={150} y={58} r={9} />
      <path className="a-tone" d="M50 118l36-38 24 24 18-16 40 30z" />
      <Line x={50} y={126} w={76} />
      <Paper x={172} y={70} w={108} h={84} />
      <path className="a-stroke" d="M190 130c10-30 24-34 30-14s20 14 42-22" />
      <Dot x={202} y={92} r={8} c="a-soft" />
      <Box x={232} y={84} w={26} h={20} />
    </>
  ),
  formula: (
    <>
      <Paper x={36} y={34} w={140} h={68} />
      <Txt x={106} y={76} size={24} c="a-text a-serif">E = mc²</Txt>
      <Paper x={132} y={88} w={154} h={66} />
      <Line x={146} y={101} w={34} c="a-tone" />
      <Line x={186} y={101} w={56} />
      <Line x={158} y={114} w={66} />
      <Line x={158} y={127} w={28} c="a-tone" />
      <Line x={192} y={127} w={70} />
      <Line x={146} y={140} w={20} />
      <Txt x={228} y={68} size={34} c="a-accent a-serif">∑</Txt>
    </>
  ),
  learn: (
    <>
      <Paper x={52} y={28} w={216} h={124} />
      <Lines x={70} y={48} widths={[176]} />
      <Line x={70} y={70} w={52} />
      <rect className="a-input" x={128} y={62} width={70} height={21} rx={5} />
      <Txt x={163} y={76.5} size={11.5} c="a-accent a-bold">1789</Txt>
      <Line x={204} y={70} w={42} />
      <Line x={70} y={96} w={140} />
      <Box x={70} y={118} w={82} h={22} r={11} c="a-tone" />
      <Txt x={111} y={133} size={11} c="a-on">Prüfen</Txt>
      <Dot x={232} y={128} r={18} c="a-soft" />
      <path className="a-stroke" d="M224 128l6 6 11-13" />
    </>
  ),
  present: (
    <>
      <Paper x={48} y={24} w={224} h={112} />
      <Line x={104} y={50} w={112} h={12} c="a-ink" />
      <Lines x={118} y={76} widths={[84]} />
      <Box x={78} y={96} w={48} h={24} />
      <Box x={136} y={96} w={48} h={24} c="a-tone" />
      <Box x={194} y={96} w={48} h={24} />
      <Path d="M160 136v22M136 164l24-10 24 10" c="a-rule a-thick" />
      <Dot x={244} y={40} r={5} c="a-red" />
    </>
  ),
  glossary: (
    <>
      <Paper x={58} y={24} w={204} h={132} />
      {['DDR', 'BIP', 'NATO'].map((abk, i) => (
        <g key={abk}>
          <Box x={74} y={42 + i * 36} w={44} h={22} r={6} />
          <Txt x={96} y={57 + i * 36} size={11} c="a-accent a-bold">{abk}</Txt>
          <Line x={132} y={47 + i * 36} w={[110, 96, 104][i]} />
          <Line x={132} y={56 + i * 36} w={[64, 78, 52][i]} />
        </g>
      ))}
    </>
  ),
  ai: (
    <>
      <Paper x={46} y={30} w={170} h={120} />
      <Line x={62} y={48} w={90} h={9} c="a-ink" />
      <Lines x={62} y={68} widths={[136, 122, 130]} />
      <Box x={62} y={108} w={138} h={28} r={7} />
      <Lines x={72} y={116} widths={[108, 76]} gap={9} />
      <path className="a-tone" d="M240 40c3 22 8 27 30 30-22 3-27 8-30 30-3-22-8-27-30-30 22-3 27-8 30-30z" />
      <path className="a-tone" d="M252 110c1.6 11 4 13.4 15 15-11 1.6-13.4 4-15 15-1.6-11-4-13.4-15-15 11-1.6 13.4-4 15-15z" />
    </>
  ),
  organize: (
    <>
      <Paper x={50} y={24} w={132} h={132} />
      <Line x={66} y={42} w={70} h={8} c="a-ink" />
      <Path d="M70 58v72M70 72h12M70 101h12M70 130h12" c="a-rule" />
      <Line x={88} y={69} w={62} />
      <Line x={88} y={98} w={74} />
      <Line x={88} y={127} w={50} />
      {[
        [196, 40, 74, 'a-tone'],
        [196, 70, 56, 'a-soft'],
        [196, 100, 68, 'a-soft'],
      ].map(([x, y, w, c]) => (
        <g key={y}>
          <Box x={x as number} y={y as number} w={w as number} h={20} r={10} c={c as string} />
          <Dot x={(x as number) + 11} y={(y as number) + 10} r={3.5} c={c === 'a-tone' ? 'a-on' : 'a-tone'} />
        </g>
      ))}
    </>
  ),
  search: (
    <>
      <Paper x={44} y={28} w={232} h={34} r={17} />
      <circle className="a-stroke" cx={66} cy={44} r={6} />
      <Path d="m70.5 48.5 5 5" />
      <Txt x={84} y={49} size={12} anchor="start" c="a-text a-mono">tag:mathe hat:offen</Txt>
      <Paper x={44} y={72} w={232} h={84} />
      {[86, 108, 130].map((y, i) => (
        <g key={y}>
          <Box x={58} y={y} w={14} h={14} />
          <Line x={82} y={y + 2} w={[96, 120, 84][i]} h={6} c="a-ink" />
          <Line x={82} y={y + 11} w={[150, 130, 164][i]} h={4} />
        </g>
      ))}
    </>
  ),
  templates: (
    <>
      <Paper x={40} y={40} w={72} h={100} />
      <Paper x={124} y={28} w={72} h={100} />
      <Paper x={208} y={40} w={72} h={100} />
      <Lines x={50} y={54} widths={[40, 52, 46]} />
      <Box x={50} y={94} w={52} h={34} />
      <Line x={134} y={42} w={38} h={7} c="a-ink" />
      <Box x={134} y={58} w={22} h={58} />
      <Lines x={162} y={60} widths={[24, 24, 20, 24, 18]} />
      <Check x={218} y={54} on />
      <Line x={234} y={57} w={34} />
      <Check x={218} y={74} />
      <Line x={234} y={77} w={28} />
      <Check x={218} y={94} />
      <Line x={234} y={97} w={36} />
      <Dot x={160} y={146} r={14} />
      <path className="a-tick" d="M154 146h12M160 140v12" />
    </>
  ),
  graph: (
    <>
      <Path d="M160 90 88 46M160 90l76-50M160 90l-84 48M160 90l68 52M236 40l36 48M88 46 46 84" c="a-rule a-thick" />
      <Dot x={160} y={90} r={22} />
      <Dot x={88} y={46} r={13} c="a-node" />
      <Dot x={236} y={40} r={15} c="a-node" />
      <Dot x={76} y={138} r={10} c="a-node" />
      <Dot x={228} y={142} r={12} c="a-node" />
      <Dot x={272} y={88} r={7} c="a-node" />
      <Dot x={46} y={84} r={7} c="a-node" />
    </>
  ),
  comments: (
    <>
      <Paper x={40} y={26} w={160} h={128} />
      <Line x={56} y={44} w={84} h={9} c="a-ink" />
      <Lines x={56} y={66} widths={[128, 116]} />
      <Box x={56} y={86} w={92} h={13} />
      <Lines x={56} y={110} widths={[120, 100, 126]} />
      <Path d="M150 92h50" c="a-rule a-dash" />
      <Paper x={200} y={68} w={86} h={54} />
      <Dot x={214} y={83} r={7} />
      <Line x={226} y={80} w={46} />
      <Lines x={210} y={98} widths={[64, 48]} />
    </>
  ),
  calendar: (
    <>
      <Paper x={66} y={22} w={188} h={136} />
      <Box x={66} y={22} w={188} h={28} r={8} c="a-tone" />
      <Txt x={160} y={41} size={12} c="a-on">Dezember</Txt>
      {Array.from({ length: 28 }, (_, i) => {
        const x = 78 + (i % 7) * 24;
        const y = 60 + Math.floor(i / 7) * 23;
        return (
          <g key={i}>
            {i === 16 && <Box x={x} y={y} w={20} h={19} r={5} />}
            <Txt x={x + 10} y={y + 11} size={9}>{i + 1}</Txt>
            {[3, 10, 16, 23].includes(i) && <Dot x={x + 10} y={y + 16} r={2} />}
          </g>
        );
      })}
    </>
  ),
  export: (
    <>
      <Paper x={48} y={32} w={92} h={116} />
      <Line x={62} y={50} w={48} h={8} c="a-ink" />
      <Lines x={62} y={70} widths={[64, 56, 62, 40]} />
      <Path d="M148 90h38M176 80l12 10-12 10" />
      {['PDF', '.md', 'HTML', 'RTF'].map((f, i) => (
        <g key={f}>
          <Box x={198} y={32 + i * 31} w={74} h={23} r={7} c={i === 0 ? 'a-tone' : 'a-soft'} />
          <Txt x={235} y={47.5 + i * 31} size={11} c={i === 0 ? 'a-on' : 'a-accent a-bold'}>{f}</Txt>
        </g>
      ))}
    </>
  ),
  storage: (
    <>
      <Paper x={50} y={36} w={132} h={92} />
      <Path d="M38 134h156" c="a-rule a-thick" />
      <Lines x={66} y={54} widths={[78, 96, 64]} gap={14} />
      <path className="a-paper" d="M232 40l38 14v30c0 28-20 44-38 52-18-8-38-24-38-52V54z" />
      <rect className="a-tone" x={218} y={82} width={28} height={22} rx={5} />
      <Path d="M224 82v-6a8 8 0 0 1 16 0v6" />
    </>
  ),
  theme: (
    <>
      <Paper x={44} y={30} w={232} h={120} />
      <path className="a-night" d="M192 30h76a8 8 0 0 1 8 8v104a8 8 0 0 1-8 8H132z" />
      <Line x={62} y={50} w={80} h={9} c="a-ink" />
      <Lines x={62} y={70} widths={[100, 88, 76]} />
      {['a-red', 'a-amber', 'a-green', 'a-tone'].map((c, i) => (
        <Dot key={c} x={70 + i * 24} y={126} r={8} c={c} />
      ))}
      <circle className="a-amber" cx={236} cy={66} r={14} />
      <circle className="a-night" cx={243} cy={60} r={12} />
    </>
  ),
  keys: (
    <>
      {[
        ['⌘', 54, 'a-paper'],
        ['⇧', 126, 'a-paper'],
        ['K', 198, 'a-tone'],
      ].map(([k, x, c]) => (
        <g key={k}>
          <rect className="a-key-shadow" x={x as number} y={58} width={68} height={68} rx={14} />
          <rect className={c as string} x={x as number} y={52} width={68} height={68} rx={14} />
          <Txt x={(x as number) + 34} y={96} size={28} c={c === 'a-tone' ? 'a-on' : 'a-text a-bold'}>{k}</Txt>
        </g>
      ))}
    </>
  ),
} satisfies Record<string, ReactNode>;

export type CoverName = keyof typeof covers;

// ---------- Erklärbilder ----------

const Ring = ({ cx, cy, r, c = 'a-ring' }: { cx: number; cy: number; r: number; c?: string }) => <circle className={c} cx={cx} cy={cy} r={r} />;

const Step = ({ x, n, title, sub }: { x: number; n: number; title: string; sub: string }) => (
  <>
    <Paper x={x} y={20} w={136} h={96} r={12} />
    <Dot x={x + 68} y={46} r={13} />
    <Txt x={x + 68} y={50.5} size={13} c="a-on">{n}</Txt>
    <Txt x={x + 68} y={82} size={14} c="a-text a-bold">{title}</Txt>
    <Txt x={x + 68} y={100} size={11.5} c="a-soft-text">{sub}</Txt>
  </>
);

export const figures = {
  /** Die drei Bereiche der App, beschriftet. */
  anatomy: {
    viewBox: '0 0 640 340',
    label: 'Aufbau der App: oben die Menüleiste, links die Seitenleiste, in der Mitte die Arbeitsfläche, rechts die Block-Leiste',
    body: (
      <>
        <Paper x={20} y={20} w={600} h={300} r={14} />
        <Path d="M20 54h600M164 54v266M490 54v266" c="a-rule" />
        <Dot x={38} y={37} r={4.5} c="a-red" />
        <Dot x={53} y={37} r={4.5} c="a-amber" />
        <Dot x={68} y={37} r={4.5} c="a-green" />
        <Txt x={320} y={42} size={13} c="a-accent a-bold">Menüleiste</Txt>
        <Box x={34} y={70} w={116} h={24} r={7} />
        <Lines x={40} y={112} widths={[86, 104, 76, 96, 68, 90]} gap={22} />
        <Box x={34} y={264} w={116} h={38} r={9} c="a-tone" />
        <Txt x={92} y={288} size={13} c="a-on">Seitenleiste</Txt>
        <Line x={196} y={80} w={160} h={16} c="a-ink" />
        <Lines x={196} y={114} widths={[262, 238, 250, 180]} gap={18} />
        <Box x={196} y={192} w={262} h={52} r={9} />
        <Lines x={212} y={208} widths={[180, 130]} gap={16} />
        <Box x={268} y={264} w={118} h={38} r={9} c="a-tone" />
        <Txt x={327} y={288} size={13} c="a-on">Arbeitsfläche</Txt>
        {[0, 1, 2, 3].map((i) => (
          <Box key={i} x={504 + (i % 2) * 54} y={72 + Math.floor(i / 2) * 50} w={46} h={42} r={7} />
        ))}
        <Box x={498} y={264} w={114} h={38} r={9} c="a-tone" />
        <Txt x={555} y={288} size={13} c="a-on">Block-Leiste</Txt>
      </>
    ),
  },
  /** Wie Notizen aufgebaut sind: Ringe wie ineinanderliegende Behälter. */
  nesting: {
    viewBox: '0 0 640 300',
    label: 'Links: eine Notiz enthält Unterseiten und diese enthalten Blöcke. Rechts: Tags verbinden Notizen quer durch alle Bereiche.',
    body: (
      <>
        <Ring cx={170} cy={150} r={134} />
        <Ring cx={170} cy={170} r={92} c="a-ring a-ring-2" />
        <Ring cx={170} cy={188} r={50} c="a-ring a-ring-3" />
        <Txt x={170} y={46} size={16} c="a-accent a-bold">Notizen</Txt>
        <Txt x={170} y={106} size={15} c="a-text a-bold">Unterseiten</Txt>
        <Txt x={170} y={193} size={14} c="a-text a-bold">Blöcke</Txt>
        {[
          [400, 70],
          [540, 110],
          [420, 196],
          [560, 226],
        ].map(([x, y]) => (
          <g key={x}>
            <Paper x={x} y={y - 24} w={56} h={64} r={8} />
            <Lines x={x + 10} y={y - 10} widths={[34, 26, 32]} />
          </g>
        ))}
        <Path d="M456 74C500 70 520 90 540 104M448 110C440 140 440 156 448 172M476 200C510 190 530 214 560 224" c="a-stroke a-dash" />
        <Box x={462} y={140} w={66} h={26} r={13} c="a-tone" />
        <Txt x={495} y={157.5} size={12} c="a-on"># Tags</Txt>
      </>
    ),
  },
  /** Vom Mitschreiben zum Wiederholen. */
  cycle: {
    viewBox: '0 0 640 172',
    label: 'Lernweg: Mitschreiben, Aufbereiten, Abfragen, Wiederholen – und wieder von vorn',
    body: (
      <>
        <Step x={8} n={1} title="Mitschreiben" sub="im Unterricht" />
        <Step x={170} n={2} title="Aufbereiten" sub="Lücken und Karten" />
        <Step x={332} n={3} title="Abfragen" sub="im Lernmodus" />
        <Step x={494} n={4} title="Wiederholen" sub="mit Abstand" />
        <Path d="M148 68h18M160 63l6 5-6 5M310 68h18M322 63l6 5-6 5M472 68h18M484 63l6 5-6 5" />
        <Path d="M562 122v12a14 14 0 0 1-14 14H254a14 14 0 0 1-14-14v-10M234 131l6-8 6 8" c="a-stroke a-dash" />
      </>
    ),
  },
  /** Vergessenskurve mit Wiederholungen. */
  curve: {
    viewBox: '0 0 640 230',
    label: 'Vergessenskurve: Nach jeder Wiederholung vergisst du langsamer, deshalb dürfen die Abstände wachsen',
    body: (
      <>
        <Path d="M60 24v160h560" c="a-rule a-thick" />
        <path className="a-soft" d="M60 40C90 104 110 126 140 132V40C178 90 215 108 260 112V40C320 74 380 86 440 90V40C500 60 560 66 610 68V184H60z" />
        <Path d="M60 40C90 104 110 126 140 132V40C178 90 215 108 260 112V40C320 74 380 86 440 90V40C500 60 560 66 610 68" c="a-stroke a-thick" />
        {[
          [140, 'nach 1 Tag'],
          [260, 'nach 3 Tagen'],
          [440, 'nach 8 Tagen'],
        ].map(([x, t]) => (
          <g key={x}>
            <Dot x={x as number} y={40} r={6} />
            <Txt x={x as number} y={204} size={12} c="a-soft-text">{t}</Txt>
          </g>
        ))}
        <Txt x={60} y={204} size={12} c="a-soft-text">heute</Txt>
        <Txt x={32} y={104} size={12} c="a-soft-text">sitzt</Txt>
        <Txt x={615} y={224} size={12} c="a-soft-text" anchor="end">Zeit →</Txt>
      </>
    ),
  },
  /** Wo die Notizen liegen. */
  places: {
    viewBox: '0 0 640 180',
    label: 'Notizen liegen auf deinem Gerät: im Browser oder in einem Ordner, und als Backup-Datei an einem zweiten Ort',
    body: (
      <>
        {[
          [20, 'Im Browser', 'Web-App'],
          [240, 'In einem Ordner', 'Desktop-App, als Dateien'],
          [460, 'Im Backup', 'eine .json-Datei'],
        ].map(([x, t, s], i) => (
          <g key={x}>
            <Paper x={x as number} y={18} w={160} h={140} r={14} />
            <Box x={(x as number) + 52} y={36} w={56} h={46} r={10} c={i === 2 ? 'a-tone' : 'a-soft'} />
            <Txt x={(x as number) + 80} y={112} size={14} c="a-text a-bold">{t}</Txt>
            <Txt x={(x as number) + 80} y={134} size={11.5} c="a-soft-text">{s}</Txt>
          </g>
        ))}
        <Path d="M188 88h44M224 82l8 6-8 6M408 88h44M444 82l8 6-8 6" />
        <Path d="M87 52h26v18H87zM87 58h26" />
        <Path d="M308 50h10l4 5h18v19h-32z" />
        <path className="a-tick" d="M540 48v20M532 60l8 9 8-9" />
      </>
    ),
  },
} satisfies Record<string, { viewBox: string; label: string; body: ReactNode }>;

export type FigureName = keyof typeof figures;

export function Cover({ name }: { name: CoverName }) {
  return (
    <svg className="hb-art" viewBox="0 0 320 180" aria-hidden="true" focusable="false">
      {covers[name]}
    </svg>
  );
}

export function Figure({ name }: { name: FigureName }) {
  const f = figures[name];
  return (
    <svg className="hb-art" viewBox={f.viewBox} role="img" aria-label={f.label}>
      {f.body}
    </svg>
  );
}
