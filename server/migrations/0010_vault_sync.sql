-- Sync je Vault: Ein Bereich gehört zu einem Vault des Kontos.
-- `name_enc`: Name des Vaults, verschlüsselt mit dem Bereichs-Schlüssel (Base64url). Der Server sieht ihn nie im Klartext;
-- weitere Geräte des Kontos entschlüsseln ihn für die Liste „In der Cloud“.
ALTER TABLE space ADD COLUMN name_enc TEXT;

-- Grabstein gelöschter Bereiche: Geräte, die den Bereich noch kennen, bekommen 410 statt 403 und schalten den Sync lokal aus.
-- Enthält nur die (zufällige) Bereichs-ID und die Zeit; der tägliche Aufräum-Lauf entfernt die Zeilen nach einem Jahr.
CREATE TABLE space_gone (
  id TEXT NOT NULL PRIMARY KEY,
  deleted_at INTEGER NOT NULL
);
CREATE INDEX space_gone_at ON space_gone (deleted_at);
