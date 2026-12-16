-- Entsperren ohne Wiederherstellungsschlüssel: (1) Freigabe auf einem anderen Gerät, (2) Passkey (WebAuthn PRF).
-- Auch hier sieht der Server nur Öffentliches und Versiegeltes; den Konto-Schlüssel kann er nicht lesen.

-- Eine Freigabe-Anfrage, immer an ein Konto gebunden.
--  kind 'request': ein angemeldetes, aber gesperrtes Gerät bittet seine anderen Geräte um den Konto-Schlüssel (device_key = sein Einmal-Schlüssel;
--                  approver_key = Einmal-Schlüssel des Geräts, das die Anfrage gerade beantwortet, für den Abgleichscode).
--  kind 'offer':   ein entsperrtes Gerät zeigt einen QR-Code (approver_key = sein Einmal-Schlüssel aus dem QR-Code); das neue Gerät, das nicht
--                  angemeldet sein muss, tritt mit device_key bei (einmal) und holt Sitzung und Konto-Schlüssel ab.
-- Zwei Minuten gültig, einmal nutzbar. poll_hash = Hash des Geheimnisses, mit dem das neue Gerät den Stand abfragt.
CREATE TABLE device_grant (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('request', 'offer')),
  user_id TEXT NOT NULL,
  poll_hash TEXT,
  device_key TEXT,
  approver_key TEXT,
  user_agent TEXT,
  place TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'claimed')),
  sealed_amk TEXT
);
CREATE INDEX device_grant_user ON device_grant (user_id, status);
CREATE INDEX device_grant_exp ON device_grant (expires_at);

-- Passkey (WebAuthn mit PRF-Erweiterung): Der Konto-Schlüssel, verpackt mit einem Schlüssel aus der PRF-Ausgabe des Passkeys.
-- `salt` ist der öffentliche PRF-Eingabewert dieses Passkeys, `wrapped_amk` nur mit dem Passkey zu öffnen.
CREATE TABLE passkey_wrap (
  user_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  salt TEXT NOT NULL,
  wrapped_amk TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, credential_id)
);
