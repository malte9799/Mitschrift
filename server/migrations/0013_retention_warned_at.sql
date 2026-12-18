-- Aufbewahrung: Wann die Warn-Mail vor der Löschung vermerkt wurde (zusammen mit `deletion_warned_for`).
-- Bereiche werden erst gelöscht, wenn für genau dieses Abo-Ende gewarnt wurde und die Warnung mindestens 14 Tage zurückliegt.
ALTER TABLE subscription ADD COLUMN deletion_warned_at INTEGER;
-- Altbestand: Wer schon vor dieser Migration gewarnt wurde (`deletion_warned_for` gesetzt), bekommt als Warnzeitpunkt den Zeitpunkt der Migration.
-- So wird sein Bereich frühestens 14 Tage nach dem Einspielen gelöscht, statt nie (NULL gälte als „nicht gewarnt“).
UPDATE subscription SET deletion_warned_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE deletion_warned_for IS NOT NULL AND deletion_warned_at IS NULL;
