import { ToggleNode } from './toggle/ToggleNode';
import { FlashcardsNode } from './flashcard/FlashcardsNode';
import { QuizNode } from './quiz/QuizNode';
import { FreetextNode, MatchingNode, OrderingNode } from './exam/nodes';
import { ClozeMark } from './cloze/ClozeMark';
import { DiagramNode } from './diagram/DiagramNode';
import { MermaidNode } from './mermaid/MermaidNode';
import { WhiteboardNode } from './whiteboard/WhiteboardNode';
import { CollectionNode } from './collection/CollectionNode';
import { LinkedCollectionNode } from './collection/LinkedCollectionNode';
import { NoteCollectionNode } from './noteCollection/NoteCollectionNode';
import { tableExtensions } from './table/tableExtensions';
import { PlotNode } from './plot/PlotNode';
import { TimelineNode } from './timeline/TimelineNode';
import { GlossaryListNode } from './glossary/GlossaryListNode';
import { GalleryNode } from './gallery/GalleryNode';
import { SvgNode } from './svg/SvgNode';
import { AttachmentNode } from './attachment/AttachmentNode';
import { TocNode } from './toc/TocNode';
import { RevisionNode } from './revision/RevisionNode';
import { PresentationNode, PresentationSlideNode } from './presentation/PresentationNode';
import { PresentationLinkNode } from './presentation/PresentationLinkNode';
import { inkExtensions } from './ink/InkNode';

/** Alle interaktiven Blöcke. Neue Blöcke hier + in editor/blockTypes.ts registrieren. */
export const learnExtensions = [
  ToggleNode,
  FlashcardsNode,
  QuizNode,
  MatchingNode,
  OrderingNode,
  FreetextNode,
  ClozeMark,
  DiagramNode,
  MermaidNode,
  WhiteboardNode,
  CollectionNode,
  LinkedCollectionNode,
  NoteCollectionNode,
  PlotNode,
  TimelineNode,
  GlossaryListNode,
  GalleryNode,
  SvgNode,
  AttachmentNode,
  TocNode,
  RevisionNode,
  PresentationNode,
  PresentationSlideNode,
  PresentationLinkNode,
  ...inkExtensions,
  ...tableExtensions,
];
