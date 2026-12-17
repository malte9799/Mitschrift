import { useState } from 'react';
import { ApiError } from './client';
import { PRICES, describeBilling, openBillingPage, useBilling, useCheckoutReturn, type Plan } from './billing';

/** Konto → „Abo“: Plan und Stand, Abschließen und Verwalten (solange es nur den Beta-Zugang gibt, ist Abschließen gesperrt). */
export function BillingSettings({ userId }: { userId: string }) {
  const info = useBilling(userId);
  const [error, setError] = useState('');
  const back = useCheckoutReturn();

  const go = (kind: 'checkout' | 'portal', plan?: Plan) =>
    void openBillingPage(kind, plan).catch((e) => setError(e instanceof ApiError ? e.message : 'Das hat nicht geklappt.'));

  return (
    <div style={{ display: 'grid', gap: 6 }} aria-label="Abo">
      <span>Abo: {info ? describeBilling(info) : '…'}</span>
      {back === 'done' && <span role="status">Danke – dein Abo ist aktiv.</span>}
      {back === 'waiting' && <span role="status">Danke! Wir warten auf die Bestätigung der Zahlung …</span>}
      {back === 'late' && <span role="status">Zahlung eingegangen, Freischaltung dauert noch einen Moment. Die Seite aktualisiert sich nicht von selbst: Lade sie in einer Minute neu.</span>}
      {info && !info.active && info.status !== 'none' && (
        <span className="mb-settings-value">Deine Vaults in der Cloud sind pausiert: Alle können weiter lesen, aber niemand kann Änderungen speichern. Mit einem Abo geht es sofort weiter. Ohne Abo werden sie nach 90 Tagen endgültig gelöscht.</span>
      )}
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        {info && !info.active && (
          <>
            <button type="button" className="b-btn b-btn-primary" disabled={!info.checkoutAvailable} onClick={() => go('checkout', 'yearly')}>
              Jährlich – {PRICES.yearly} €
            </button>
            <button type="button" className="b-btn" disabled={!info.checkoutAvailable} onClick={() => go('checkout', 'monthly')}>
              Monatlich – {PRICES.monthly} €
            </button>
          </>
        )}
        {info?.portalAvailable && (
          <button type="button" className="b-btn" onClick={() => go('portal')}>
            Abo verwalten
          </button>
        )}
      </span>
      {info && !info.active && (
        <span className="mb-settings-value">
          {PRICES.monthly} € im Monat oder {PRICES.yearly} € im Jahr (zwei Monate geschenkt). Damit syncst du deine eigenen Vaults und teilst Notizen und Ordner; mitarbeiten, wenn andere dich einladen, geht auch ohne Abo.
        </span>
      )}
      {info && !info.active && !info.checkoutAvailable && <span className="mb-settings-value">Das Bezahlen ist noch nicht freigeschaltet. Bis dahin gibt es Zugänge auf Einladung (Beta).</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
