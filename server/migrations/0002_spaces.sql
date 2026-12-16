-- Bereiche, Mitglieder, Einladungen und WebSocket-Tickets. Zeiten sind Millisekunden seit 1970.
-- Keine Fremdschlüssel auf "user": Aufräumen beim Löschen des Kontos passiert ausdrücklich (src/spaces.ts).
CREATE TABLE space (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX space_owner ON space (owner_id);

CREATE TABLE space_member (
  space_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, user_id)
);
CREATE INDEX space_member_user ON space_member (user_id);

-- Nur der Hash des Tokens wird gespeichert; der Klartext steht allein im Einladungslink.
CREATE TABLE space_invite (
  token_hash TEXT NOT NULL PRIMARY KEY,
  space_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_by TEXT
);
CREATE INDEX space_invite_space ON space_invite (space_id);

-- Kurzlebige Einmal-Tickets für den WebSocket (Browser können dort keine Header setzen).
CREATE TABLE ws_ticket (
  token_hash TEXT NOT NULL PRIMARY KEY,
  space_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX ws_ticket_exp ON ws_ticket (expires_at);
