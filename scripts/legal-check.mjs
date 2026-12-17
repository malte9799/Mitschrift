// Prüft vor dem Veröffentlichen, ob in src/legal/operator.ts noch Platzhalter stehen (Exit-Code 1). Der normale Build bricht deswegen nicht ab.
//   pnpm legal:check
import { findPlaceholders } from '../src/legal/operator.ts';

const open = findPlaceholders();
if (open.length) {
  console.error(`Impressum/Datenschutz: noch ${open.length} Platzhalter in src/legal/operator.ts: ${open.join(', ')}`);
  process.exit(1);
}
console.log('Impressum/Datenschutz: keine Platzhalter mehr.');
