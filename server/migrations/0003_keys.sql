-- Phase 2: Konto-Schlüssel, Bereichs-Schlüssel je Mitglied und Version, Einladungen ohne Schlüssel im Link.
-- Alles hier ist verpackt oder öffentlich: Der Server kann damit nichts entschlüsseln.

-- Je Konto: öffentlicher Schlüssel (X25519), privater Schlüssel (mit dem Konto-Schlüssel verschlüsselt) und der
-- Konto-Schlüssel selbst, verpackt mit dem Wiederherstellungsschlüssel. Alle Werte base64url.
CREATE TABLE account_keys (
  user_id TEXT NOT NULL PRIMARY KEY,
  public_key TEXT NOT NULL,
  enc_private_key TEXT NOT NULL,
  wrapped_amk_recovery TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Aktuelle Version des Bereichs-Schlüssels; nach dem Entfernen eines Mitglieds muss ein Besitzer-Gerät rotieren.
ALTER TABLE space ADD COLUMN key_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE space ADD COLUMN needs_rotation INTEGER NOT NULL DEFAULT 0;

-- `pending_key`: Einladung angenommen, der Bereichs-Schlüssel fehlt noch (kein Zugriff, bis ein Besitzer-Gerät ihn verpackt hat).
-- `proof` = HMAC(Einladungs-Geheimnis, öffentlicher Schlüssel); nur Link-Besitzer und Mitglieder können ihn bilden.
ALTER TABLE space_member ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_key'));
ALTER TABLE space_member ADD COLUMN public_key TEXT;
ALTER TABLE space_member ADD COLUMN proof TEXT;
ALTER TABLE space_member ADD COLUMN invite_hash TEXT;

-- Einladungs-Geheimnis, verschlüsselt mit dem Bereichs-Schlüssel der Version `key_version` (Mitglieder lesen es, der Server nicht).
ALTER TABLE space_invite ADD COLUMN enc_secret TEXT;
ALTER TABLE space_invite ADD COLUMN key_version INTEGER;

-- Bereichs-Geheimnis je Mitglied und Version, verpackt für dessen öffentlichen Schlüssel (Sealed Box).
CREATE TABLE space_key (
  space_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  wrapped_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, user_id, version)
);
CREATE INDEX space_key_user ON space_key (user_id);
