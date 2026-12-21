/** Werkzeug-Zustand der Handschrift-Leiste: zuletzt benutztes Werkzeug, Farbe und Breite je Werkzeug (localStorage). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, PEN_COLORS, PEN_WIDTHS, type InkTool } from '../model';

export type ToolId = 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'shape' | 'laser';
export type PenType = Exclude<InkTool, 'highlighter'>;
export type EraserMode = 'stroke' | 'precise' | 'highlighter';
/** Werkzeuge mit Farbe und Breite. */
export type DrawId = 'pen' | 'highlighter' | 'shape';

export const PEN_TYPES: PenType[] = ['ball', 'fountain', 'brush', 'pencil'];
export const ERASER_MODES: { id: EraserMode; label: string; hint: string }[] = [
  { id: 'stroke', label: 'Ganze Striche', hint: 'Löscht den berührten Strich vollständig' },
  { id: 'precise', label: 'Genau', hint: 'Löscht nur die berührten Teilstücke' },
  { id: 'highlighter', label: 'Nur Textmarker', hint: 'Löscht nur Textmarker-Striche' },
];
/** Radierer-Radius in pt. */
export const ERASER_SIZES = [3, 6, 10, 16];

export interface ToolPrefs {
  tool: ToolId;
  penType: PenType;
  eraserMode: EraserMode;
  eraserSize: number;
  color: Record<DrawId, string>;
  width: Record<DrawId, number>;
}

const KEY = 'mitschrift.ink.tools';
export const FINGER_KEY = 'mitschrift.ink.fingerDraws';

export const DEFAULT_PREFS: ToolPrefs = {
  tool: 'pen',
  penType: 'ball',
  eraserMode: 'stroke',
  eraserSize: 6,
  color: { pen: PEN_COLORS[0], highlighter: HIGHLIGHTER_COLORS[0], shape: PEN_COLORS[0] },
  width: { pen: PEN_WIDTHS[1], highlighter: HIGHLIGHTER_WIDTHS[1], shape: PEN_WIDTHS[1] },
};

const TOOLS: ToolId[] = ['pen', 'highlighter', 'eraser', 'lasso', 'shape', 'laser'];
const isColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const isNum = (n: unknown): n is number => typeof n === 'number' && n > 0 && n < 200;

export function loadPrefs(): ToolPrefs {
  const d = DEFAULT_PREFS;
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ToolPrefs> | null;
    if (!j) return d;
    const pick = <T extends string | number>(rec: unknown, id: DrawId, ok: (v: unknown) => v is T, fb: T): T => {
      const v = (rec as Record<string, unknown> | undefined)?.[id];
      return ok(v) ? v : fb;
    };
    const ids: DrawId[] = ['pen', 'highlighter', 'shape'];
    return {
      tool: TOOLS.includes(j.tool as ToolId) ? (j.tool as ToolId) : d.tool,
      penType: PEN_TYPES.includes(j.penType as PenType) ? (j.penType as PenType) : d.penType,
      eraserMode: ERASER_MODES.some((m) => m.id === j.eraserMode) ? (j.eraserMode as EraserMode) : d.eraserMode,
      eraserSize: ERASER_SIZES.includes(j.eraserSize as number) ? (j.eraserSize as number) : d.eraserSize,
      color: Object.fromEntries(ids.map((id) => [id, pick(j.color, id, isColor, d.color[id])])) as Record<DrawId, string>,
      width: Object.fromEntries(ids.map((id) => [id, pick(j.width, id, isNum, d.width[id])])) as Record<DrawId, number>,
    };
  } catch {
    return d;
  }
}

export function usePrefs(): [ToolPrefs, (patch: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => void, { current: ToolPrefs }] {
  const [prefs, setPrefs] = useState(loadPrefs);
  const ref = useRef(prefs);
  ref.current = prefs;
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* Speicher voll oder gesperrt – dann gilt der Zustand nur für diese Sitzung. */
    }
  }, [prefs]);
  const update = useCallback((patch: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => {
    setPrefs((p) => ({ ...p, ...(typeof patch === 'function' ? patch(p) : patch) }));
  }, []);
  return [prefs, update, ref];
}

export function useFingerDraws(): [boolean, (v: boolean) => void, { current: boolean }] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(FINGER_KEY) === '1';
    } catch {
      return false;
    }
  });
  const ref = useRef(on);
  ref.current = on;
  const set = useCallback((v: boolean) => {
    setOn(v);
    try {
      localStorage.setItem(FINGER_KEY, v ? '1' : '0');
    } catch {
      /* siehe oben */
    }
  }, []);
  return [on, set, ref];
}

/** Zeichenwerkzeug hinter dem Werkzeug (`null` bei Radierer, Lasso, Laser). */
export function drawIdOf(t: ToolId): DrawId | null {
  return t === 'pen' || t === 'highlighter' || t === 'shape' ? t : null;
}

/** Stiftart für neue Striche. */
export function strokeToolOf(p: ToolPrefs, t: ToolId = p.tool): InkTool {
  return t === 'highlighter' ? 'highlighter' : p.penType;
}
