-- Anmeldung der Desktop-App über den System-Browser (PKCE-artig, siehe server/src/appLogin.ts).
-- `challenge` = base64url(SHA-256(verifier)); der Verifier bleibt in der App. `code_hash` = SHA-256 des Einmal-Codes, den nur die
-- bestätigende Browser-Seite sieht. `failures`: Fehlversuche beim Abholen, ab 5 ist die Anfrage verbrannt.
CREATE TABLE app_login (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  user_id TEXT,
  code_hash TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX app_login_expires_idx ON app_login (expires_at);
CREATE INDEX app_login_user_idx ON app_login (user_id);
