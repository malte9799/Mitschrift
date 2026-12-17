-- Teilen unabhängig vom Sync: Eine Freigabe gehört einem Konto (Besitzer), nicht mehr einem Bereich.
-- `space_id` bleibt nur für Altbestand (kann leer sein). `kind`: note (eine Notiz) | folder (Notiz mit allen Unterseiten, auch späteren).
-- `access`: invited (nur Eingeladene) | link_read | link_edit. `write_hash` gibt es nur bei link_edit.
-- `key_version`: zählt hoch, wenn der Freigabe-Schlüssel rotiert wird (Entfernen einer Person); alte Links tragen die alte Version und liefern 410.
-- `needs_rotation`: eine Person wurde entfernt, die Rotation steht noch aus (ein Gerät des Besitzers holt sie nach).
-- `title_enc`: Titel, mit dem Freigabe-Schlüssel verschlüsselt (für die Liste „Mit mir geteilt“, ohne den Raum zu öffnen).
CREATE TABLE share_new (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  space_id TEXT,
  created_by TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  access TEXT NOT NULL DEFAULT 'link_read',
  write_hash TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  needs_rotation INTEGER NOT NULL DEFAULT 0,
  title_enc TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
INSERT INTO share_new (id, owner_id, space_id, created_by, kind, access, write_hash, key_version, created_at, revoked_at)
  SELECT id, created_by, space_id, created_by, 'note', CASE WHEN write_hash IS NULL THEN 'link_read' ELSE 'link_edit' END, write_hash, 1, created_at, revoked_at FROM share;
DROP TABLE share;
ALTER TABLE share_new RENAME TO share;
CREATE INDEX share_space ON share (space_id);
CREATE INDEX share_owner ON share (owner_id);

-- Eingeladene Personen (nach E-Mail-Adresse, klein geschrieben). `user_id` wird erst bekannt, wenn es ein Konto gibt.
-- `status`: pending (noch kein Schlüssel versiegelt) | active. `sealed_key`: Freigabe-Schlüssel (mit Schreib-Geheimnis) für den öffentlichen Konto-Schlüssel der Person versiegelt.
CREATE TABLE share_member (
  share_id TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  sealed_key TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  invited_at INTEGER NOT NULL,
  PRIMARY KEY (share_id, email)
);
CREATE INDEX share_member_email ON share_member (email);
