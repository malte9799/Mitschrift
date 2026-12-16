-- Phase 2: QR-Kopplung eines neuen Geräts (zwei Minuten gültig, einmal nutzbar) und eine einfache Mengenbegrenzung je IP.
-- Der Server sieht nur den Einmal-Schlüssel des neuen Geräts (öffentlich) und den Konto-Schlüssel versiegelt für diesen Schlüssel.
CREATE TABLE pairing (
  id TEXT NOT NULL PRIMARY KEY,
  poll_hash TEXT NOT NULL,
  device_key TEXT NOT NULL,
  user_agent TEXT,
  place TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- pending: wartet auf Scan · scanned: ein angemeldetes Gerät zeigt die Anfrage an · approved: bestätigt · claimed: abgeholt
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scanned', 'approved', 'claimed')),
  approver_id TEXT,
  approver_key TEXT,
  sealed_amk TEXT
);
CREATE INDEX pairing_exp ON pairing (expires_at);

CREATE TABLE rate_limit (
  key TEXT NOT NULL PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
