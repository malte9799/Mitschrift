-- Teilen: Grabsteine für beendete Freigaben und ein Index auf die Konto-ID der Mitglieder.
-- `share_gone`: Freigabe-IDs, die nie wieder vergeben werden dürfen (widerrufen, mit dem Konto oder Bereich gelöscht, vom Aufräum-Lauf entfernt).
-- Besucher alter Links und Mitglieder bekommen so 410 statt 404, und niemand kann eine bekannte ID neu anlegen (der Link-Schlüssel wäre ihm bekannt).
-- Die Zeilen enthalten nur die zufällige ID und einen Zeitpunkt; sie werden bewusst nicht aufgeräumt.
CREATE TABLE share_gone (
  id TEXT NOT NULL PRIMARY KEY,
  deleted_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO share_gone (id, deleted_at) SELECT id, revoked_at FROM share WHERE revoked_at IS NOT NULL;
CREATE INDEX share_member_user ON share_member (user_id);
