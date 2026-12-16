/** Karteikarten an Anki übergeben – über das Add-on AnkiConnect auf diesem Rechner. */
import type { LearnCard } from '@/learn/cards';
import { netFetch, readJson } from './net';

const MODEL = 'Mitschrift';

async function anki<T>(action: string, params: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await netFetch('http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ action, version: 6, params }) });
  } catch {
    throw new Error('Anki ist nicht erreichbar. Starte Anki mit dem Add-on AnkiConnect (Code 2055492159).');
  }
  const json = await readJson<{ result: T; error: string | null }>(res, 'Anki');
  if (json.error) throw new Error(`Anki: ${json.error}`);
  return json.result;
}

export const ankiVersion = () => anki<number>('version');

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

/** Legt fehlende Karten im Stapel „Mitschrift::Notiztitel“ an; vorhandene bleiben unangetastet. */
export async function sendToAnki(cards: LearnCard[]): Promise<{ added: number; skipped: number }> {
  if (!cards.length) return { added: 0, skipped: 0 };
  // Eigener Kartentyp: die eingebauten heißen je nach Anki-Sprache anders.
  if (!(await anki<string[]>('modelNames')).includes(MODEL)) {
    await anki('createModel', {
      modelName: MODEL,
      inOrderFields: ['Vorderseite', 'Rückseite'],
      cardTemplates: [{ Front: '{{Vorderseite}}', Back: '{{FrontSide}}<hr id=answer>{{Rückseite}}' }],
    });
  }
  const notes = cards.map((c) => ({
    deckName: `Mitschrift::${c.noteTitle.replace(/::/g, ':')}`,
    modelName: MODEL,
    fields: { Vorderseite: html(c.front), Rückseite: html(c.back) },
    options: { allowDuplicate: false, duplicateScope: 'deck' },
  }));
  for (const deck of new Set(notes.map((n) => n.deckName))) await anki('createDeck', { deck });
  const possible = await anki<boolean[]>('canAddNotes', { notes });
  const fresh = notes.filter((_, i) => possible[i]);
  if (fresh.length) await anki('addNotes', { notes: fresh });
  return { added: fresh.length, skipped: cards.length - fresh.length };
}
