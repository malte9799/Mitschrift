/** Abschnitte des Handbuchs – gliedern Navigation und Startseite; der Ton färbt die Illustrationen. */
export const SECTIONS = {
  start: { title: 'Loslegen', icon: 'home', tone: 'blue' },
  blocks: { title: 'Inhalte & Blöcke', icon: 'layoutGrid', tone: 'purple' },
  learn: { title: 'Lernen & Vortragen', icon: 'cards', tone: 'amber' },
  order: { title: 'Ordnen & Finden', icon: 'folder', tone: 'teal' },
  data: { title: 'Sichern & Einstellen', icon: 'sliders', tone: 'pink' },
} as const;

export type SectionId = keyof typeof SECTIONS;
