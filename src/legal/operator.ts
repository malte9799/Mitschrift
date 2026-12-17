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
  name: 'Malte Hilpert',
  street: 'Gallentiner Chaussee 3',
  city: '23996 Bad Kleinen',
  email: 'hilpertmalte@gmail.com',
  phone: null,
  responsible: null,
  vatId: null,
  authority: 'Der Landesbeauftragte für Datenschutz und Informationsfreiheit Mecklenburg-Vorpommern, Werderstraße 74a, 19055 Schwerin',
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
