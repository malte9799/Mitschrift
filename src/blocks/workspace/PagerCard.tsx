import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/ui/Icon';

interface PagerCardProps {
  icon: IconName;
  badge: string;
  noun: [one: string, many: string];
  count: number;
  /** Gezeigte Folie/Seite (schon auf den gültigen Bereich begrenzt). */
  index: number;
  onIndex: (i: number) => void;
  /** Titel der gezeigten Folie (Tooltip). */
  posTitle?: string;
  /** Neben dem Abzeichen (z. B. Titel der verknüpften Notiz). */
  headExtra?: ReactNode;
  actions?: ReactNode;
  /** Die Vorschau. */
  children: ReactNode;
}

/** Karte im Text für Präsentation und Handschrift: Kopf, Vorschau, Blättern. */
export function PagerCard({ icon, badge, noun: [one, many], count, index: i, onIndex, posTitle, headExtra, actions, children }: PagerCardProps) {
  const go = (d: number) => onIndex(Math.max(0, Math.min(count - 1, i + d)));
  return (
    <>
      <div className="b-block-head">
        <span className="b-block-badge">
          <Icon name={icon} /> {badge}
        </span>
        {headExtra}
        <span className="wc-side">
          <span className="wc-count">{count === 1 ? `1 ${one}` : `${count} ${many}`}</span>
          {actions}
        </span>
      </div>
      {children}
      {count > 1 && (
        <div className="wc-nav">
          <button type="button" className="wc-arrow" onClick={() => go(-1)} disabled={i === 0} aria-label={`Vorherige ${one}`}>
            <Icon name="chevron" className="wc-prev" />
          </button>
          <span className="wc-pos" title={posTitle}>
            {one} {i + 1} von {count}
          </span>
          <button type="button" className="wc-arrow" onClick={() => go(1)} disabled={i >= count - 1} aria-label={`Nächste ${one}`}>
            <Icon name="chevron" className="wc-next" />
          </button>
        </div>
      )}
    </>
  );
}
