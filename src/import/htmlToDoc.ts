import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { getSchema } from '@tiptap/core';
import { noteExtensions } from '@/editor/extensions';
import type { PMNode } from '@/export/model';

let parser: PMDOMParser | null = null;

/** HTML (aus `markdownToHtml`) → Tiptap-Dokument, ohne dass ein Editor geöffnet sein muss. */
export function htmlToDoc(html: string): PMNode {
  parser ??= PMDOMParser.fromSchema(getSchema(noteExtensions));
  const dom = new window.DOMParser().parseFromString(html, 'text/html');
  return parser.parse(dom.body).toJSON() as PMNode;
}
