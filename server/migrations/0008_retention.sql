-- Aufbewahrung (täglicher Aufräum-Lauf, src/retention.ts): Für welchen Abo-Ende-Zeitpunkt der Besitzer schon vor der Löschung gewarnt wurde.
-- Endet ein Abo nach einem erneuten Abschluss ein zweites Mal, ist der Zeitpunkt ein anderer und die Warnung geht noch einmal raus.
ALTER TABLE subscription ADD COLUMN deletion_warned_for INTEGER;
