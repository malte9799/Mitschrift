-- Link-Freigaben (Phase 5): eine Notiz per Link teilen, Ende-zu-Ende-verschlüsselt, auch für Personen ohne Konto.
-- Jede Freigabe ist ein kleiner eigener Sync-Raum (Durable Object `ShareDO`). Den Schlüssel (steht im Link nach dem #) kennt der Server nie.
-- `write_hash`: SHA-256 (hex) des Schreib-Geheimnisses eines Bearbeiten-Links; NULL bei reinen Lese-Links. Das Geheimnis selbst liegt nie auf dem Server.
-- `revoked_at`: widerrufen (Durable Object geleert); die Zeile bleibt kurz, damit Besucher „widerrufen“ statt „unbekannt“ sehen, der Aufräum-Lauf entfernt sie.
CREATE TABLE share (
  id TEXT NOT NULL PRIMARY KEY,
  space_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  write_hash TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX share_space ON share (space_id);
