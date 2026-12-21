/** Informationen des Folien-Editors mit Reitern. */
import { InspectorTabs, type InspectorTabDef } from '@/blocks/workspace/InspectorTabs';
import { AnimateTab } from './AnimateTab';
import { ArrangeTab } from './ArrangeTab';
import { FormatTab } from './FormatTab';
import { SlideTab, ThemeTab } from './SlideTab';

export type InspectorTab = 'format' | 'arrange' | 'animate' | 'slide' | 'theme';
const TABS: InspectorTabDef<InspectorTab>[] = [
  { id: 'format', label: 'Format' },
  { id: 'arrange', label: 'Anordnen' },
  { id: 'animate', label: 'Animieren' },
  { id: 'slide', label: 'Folie' },
  { id: 'theme', label: 'Thema' },
];

export function Inspector({ tab, setTab }: { tab: InspectorTab; setTab: (t: InspectorTab) => void }) {
  return (
    <InspectorTabs tabs={TABS} tab={tab} setTab={setTab}>
      {tab === 'format' && <FormatTab />}
      {tab === 'arrange' && <ArrangeTab />}
      {tab === 'animate' && <AnimateTab />}
      {tab === 'slide' && <SlideTab />}
      {tab === 'theme' && <ThemeTab />}
    </InspectorTabs>
  );
}
