import { LegalPage, Op } from './LegalPage';
import { OPERATOR as o } from './operator';

/** Impressum nach § 5 DDG. Die Angaben stehen in `operator.ts`. */
export function ImpressumPage() {
  return (
    <LegalPage title="Impressum">
      <h2>Angaben nach § 5 DDG</h2>
      <p>
        <Op value={o.name} />
        <br />
        <Op value={o.street} />
        <br />
        <Op value={o.city} />
        <br />
        Deutschland
      </p>
      <h2>Kontakt</h2>
      <p>
        E-Mail: <Op value={o.email} />
        {o.phone && (
          <>
            <br />
            Telefon: <Op value={o.phone} />
          </>
        )}
      </p>
      {o.vatId && (
        <>
          <h2>Umsatzsteuer-ID</h2>
          <p>
            Umsatzsteuer-Identifikationsnummer nach § 27a UStG: <Op value={o.vatId} />
          </p>
        </>
      )}
      {o.responsible && (
        <>
          <h2>Verantwortlich für Inhalte nach § 18 Abs. 2 MStV</h2>
          <p>
            <Op value={o.responsible} />
          </p>
        </>
      )}
      <h2>Lizenz</h2>
      <p>Mitschrift steht unter der Lizenz CC BY-NC 4.0 (nicht-kommerzielle Nutzung mit Namensnennung).</p>
      <h2>Hinweis zu Inhalten</h2>
      <p>
        Notizen, die du in Mitschrift schreibst, bleiben bei dir. Wenn du Bereiche teilst, sind die Inhalte Ende-zu-Ende-verschlüsselt: Wir können sie nicht lesen und deshalb auch nicht prüfen. Hinweise auf rechtswidrige Inhalte oder
        Missbrauch schick bitte an die oben genannte E-Mail-Adresse.
      </p>
    </LegalPage>
  );
}
