import { confirmDialog } from '@/ui/Dialog';
import { builtinStorageName } from '@/platform';
import type { MigrationPrompt } from '@/storage/vault';

/** Rückfrage beim Wechsel in einen Ordner: Sollen die bisherigen Notizen mitkommen? */
export const askMigration: MigrationPrompt = ({ folderName, folderHasData, count, fromFolder }) => {
  const from = fromFolder ? 'dem bisherigen Ordner' : `dem ${builtinStorageName}`;
  const what = count === 1 ? 'Die Notiz' : `Die ${count} Notizen`;
  return confirmDialog(
    folderHasData
      ? `„${folderName}“ enthält schon Mitschrift-Notizen. ${what} aus ${from} dazunehmen? Bei gleichen Notizen gewinnt die neuere Fassung.`
      : `${what} aus ${from} nach „${folderName}“ übernehmen? Sie liegen dann als Dateien in diesem Ordner.`,
    { confirmLabel: 'Übernehmen', cancelLabel: 'Nicht übernehmen' },
  );
};
