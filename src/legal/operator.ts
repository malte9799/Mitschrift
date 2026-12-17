/**
 * Angaben zum Betreiber für Impressum (§ 5 DDG) und Datenschutzerklärung (DSGVO). Hier und nirgends sonst eintragen.
 *
 * Alles in eckigen Klammern mit „eintragen“ ist ein Platzhalter und wird auf den Seiten /impressum und /datenschutz
 * sichtbar als Entwurf angezeigt. Ob noch Platzhalter übrig sind, prüft `pnpm legal:check` (vor dem Veröffentlichen laufen lassen).
 * Optionale Angaben auf `null` lassen, wenn es sie nicht gibt – sie erscheinen dann nicht.
 * Keine Daten erfinden: nur eintragen, was stimmt.
 */
export interface Operator {
  /** Vor- und Nachname (bzw. Firma mit Rechtsform) */
  name: string;
  /** Straße und Hausnummer (ladungsfähige Anschrift, kein Postfach) */
  street: string;
  /** PLZ und Ort */
  city: string;
  /** E-Mail-Adresse für schnelle Kontaktaufnahme (auch für Datenschutzanfragen) */
  email: string;
  /** Telefon, optional (nicht Pflicht, solange es einen anderen schnellen Kontaktweg gibt) */
  phone: string | null;
  /** Verantwortlich für Inhalte nach § 18 Abs. 2 MStV (nur bei journalistisch-redaktionellen Inhalten), optional */
  responsible: string | null;
  /** Umsatzsteuer-ID nach § 27a UStG, optional (nur falls vorhanden) */
  vatId: string | null;
  /** Zuständige Datenschutz-Aufsichtsbehörde (richtet sich nach dem Sitz des Betreibers, z. B. der Landesdatenschutzbeauftragte des Bundeslandes) */
  authority: string;
}

export const OPERATOR: Operator = {
  name: '[Name eintragen]',
  street: '[Straße und Hausnummer eintragen]',
  city: '[PLZ und Ort eintragen]',
  email: '[E-Mail-Adresse eintragen]',
  phone: null,
  responsible: null,
  vatId: null,
  authority: '[Zuständige Datenschutz-Aufsichtsbehörde eintragen]',
};

/** Ein Platzhalter ist ein Text in eckigen Klammern, der „eintragen“ enthält. */
const PLACEHOLDER = /\[[^\]]*eintragen[^\]]*\]/i;

/** Namen aller Felder, in denen noch ein Platzhalter steht (leer = fertig). */
export function findPlaceholders(op: Operator = OPERATOR): (keyof Operator)[] {
  return (Object.keys(op) as (keyof Operator)[]).filter((k) => {
    const v = op[k];
    return typeof v === 'string' && (PLACEHOLDER.test(v) || v.trim() === '');
  });
}

/** Solange das gilt, zeigen die Rechtsseiten einen Entwurfs-Hinweis. */
export const legalIsDraft = (op: Operator = OPERATOR) => findPlaceholders(op).length > 0;
