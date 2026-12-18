import { deckToJSON } from '@/blocks/presentation/model';
import { createNote } from '@/app/actions';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { plural } from '@/ui/plural';
import { KEYNOTE_HINT } from './keynote';
import { importPresentationFile, PRESENTATION_EXTENSIONS } from './index';

function pick(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = PRESENTATION_EXTENSIONS.map((e) => `.${e}`).join(',');
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Menü „Importieren › Präsentation“: Datei wählen, einlesen, als Präsentationsnotiz anlegen und öffnen. */
export async function runPresentationImport(open: (noteId: string) => void, picked?: File) {
  try {
    const file = picked ?? (await pick());
    if (!file) return;
    const isKey = file.name.toLowerCase().endsWith('.key');
    const { title, deck, warnings } = await importPresentationFile(file);
    if (!deck.slides.length) {
      await alertDialog(isKey ? `${KEYNOTE_HINT} In dieser Datei war kein Vorschaubild zu finden.` : 'In der Datei wurden keine Folien gefunden.');
      return;
    }
    if (isKey) {
      const ok = await confirmDialog(`${KEYNOTE_HINT}\n\nIn dieser Datei lag nur das Vorschaubild der ersten Folie. Als einfolige Präsentation anlegen?`, { confirmLabel: 'Anlegen' });
      if (!ok) return;
    }
    const note = await createNote({ title, content: JSON.stringify({ type: 'doc', content: [deckToJSON(deck)] }) });
    open(note.id);
    if (!isKey && warnings.length) await alertDialog(`${plural(deck.slides.length, 'Folie', 'Folien')} importiert. Beachte:\n\n${warnings.map((w) => `• ${w}`).join('\n')}`);
  } catch (err) {
    console.error(err);
    await alertDialog(err instanceof Error && err.message ? `Import fehlgeschlagen: ${err.message}` : 'Import fehlgeschlagen. Die Datei ließ sich nicht lesen.');
  }
}
