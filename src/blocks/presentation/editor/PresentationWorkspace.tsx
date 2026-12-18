import type { DeckRef } from '../ops';

export interface PresentationWorkspaceProps {
  /** Die bearbeitete Präsentation (Editor + Position des `presentation`-Knotens). */
  deck: DeckRef;
  /** Vorführen ab Folie `from` (Index). `presenter`: mit Referentenansicht. */
  onPresent: (from: number, presenter?: boolean) => void;
  /** Nur eingebettet (Vollfenster aus einer Textnotiz): Schließen-Knopf zeigen. */
  onClose?: () => void;
  /** Eingebettet: Titel im eigenen Kopf (Präsentationsnotizen haben den Notiztitel darüber). */
  title?: string;
  /** Nur lesen (gesperrt, geteilt ohne Schreibrecht, Lernmodus). */
  readOnly?: boolean;
  /** Meldet die gerade ausgewählte Folie (Index) – für „Präsentieren ab aktueller Folie“ (⇧⌥⌘P). */
  onActiveSlide?: (index: number) => void;
}

/** Folien-Editor (Platzhalter – wird vom Editor-Agenten ersetzt). */
export function PresentationWorkspace(_props: PresentationWorkspaceProps) {
  return <div className="pe-root">Folien-Editor kommt hier hin.</div>;
}
