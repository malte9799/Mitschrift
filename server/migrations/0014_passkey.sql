-- Passkeys zum Anmelden (Plugin @better-auth/passkey 1.7.30). Tabelle wie von `getMigrations` erzeugt (Schema des Plugins),
-- mit einer Abweichung: `credentialID` ist eindeutig (das Plugin sucht beim Anmelden nur danach; so kann keine ID doppelt vorkommen).
-- Nicht zu verwechseln mit `passkey_wrap` (Entsperr-Passkeys, 0005).
CREATE TABLE "passkey" ("id" text NOT NULL PRIMARY KEY, "name" text, "publicKey" text NOT NULL, "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE, "credentialID" text NOT NULL, "counter" integer NOT NULL, "deviceType" text NOT NULL, "backedUp" integer NOT NULL, "transports" text, "createdAt" date, "aaguid" text);

CREATE INDEX "passkey_userId_idx" ON "passkey" ("userId");
CREATE UNIQUE INDEX "passkey_credentialID_idx" ON "passkey" ("credentialID");
