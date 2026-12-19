/**
 * Wo die Informationen erscheinen:
 *  - Notizseite: in der rechten App-Leiste (`host`; `null`, solange sie zu ist),
 *  - Vollfenster aus einer Textnotiz (`host` nicht gesetzt): eigene Spalte, am Handy ein Blatt von unten.
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function InspectorSlot({ host, mobile, open, onClose, children }: { host: HTMLElement | null | undefined; mobile: boolean; open: boolean; onClose: () => void; children: ReactNode }) {
  if (host !== undefined) return host ? createPortal(children, host) : null;
  if (!open) return null;
  if (!mobile) return <>{children}</>;
  return (
    <>
      <div className="ws-sheet-backdrop" onClick={onClose} />
      <div className="ws-sheet" role="dialog" aria-label="Informationen">
        <div className="ws-sheet-head">
          <span className="ws-sheet-grab" />
          <button type="button" className="ws-sheet-done" onClick={onClose}>
            Fertig
          </button>
        </div>
        {children}
      </div>
    </>
  );
}
