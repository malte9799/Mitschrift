import { describe, expect, it } from 'vitest';
import { OPERATOR, findPlaceholders, legalIsDraft, type Operator } from './operator';

const filled: Operator = { name: 'Erika Beispiel', street: 'Musterweg 1', city: '12345 Musterstadt', email: 'kontakt@beispiel.example', phone: null, responsible: null, vatId: null, authority: 'Eine Behörde' };

describe('Betreiber-Angaben', () => {
  it('erkennt Platzhalter und nennt die Felder', () => {
    expect(findPlaceholders(filled)).toEqual([]);
    expect(legalIsDraft(filled)).toBe(false);
    expect(findPlaceholders({ ...filled, name: '[Name eintragen]', authority: '[Behörde eintragen]' })).toEqual(['name', 'authority']);
    expect(findPlaceholders({ ...filled, email: '   ' })).toEqual(['email']);
    expect(legalIsDraft({ ...filled, street: '[Straße eintragen]' })).toBe(true);
  });

  it('optionale Angaben dürfen fehlen (null), aber nicht als Platzhalter stehen bleiben', () => {
    expect(findPlaceholders({ ...filled, phone: null, vatId: null, responsible: null })).toEqual([]);
    expect(findPlaceholders({ ...filled, vatId: '[USt-IdNr. eintragen]' })).toEqual(['vatId']);
  });

  it('Streng-Prüfung für die Veröffentlichung: LEGAL_STRICT=1 pnpm test schlägt fehl, solange Platzhalter da sind', () => {
    if (process.env.LEGAL_STRICT !== '1') return;
    expect(findPlaceholders(OPERATOR)).toEqual([]);
  });
});
