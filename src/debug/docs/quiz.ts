import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'quiz',
  title: 'Debug: Quiz',
  blocks: ['quiz'],
  doc: debugPage(
    'Richtige Antwort markieren; im Lernmodus beantworten.',
    block('quiz', { questions: [{ question: 'Wo liegt die DNA bei Eukaryoten?', options: ['Zellkern', 'Zellwand'], correct: 0, why: 'Im Zellkern.' }] }),
  ),
};
export default doc;
