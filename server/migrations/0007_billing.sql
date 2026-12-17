-- Abo (Phase 4). Anbieter-neutral: Webhooks eines Zahlungsanbieters (oder ein manueller Beta-Zugang) landen hier.
-- Zeiten sind Millisekunden seit 1970. Keine Fremdschlüssel auf "user" (Aufräumen: src/spaces.ts, deleteAccountData).
CREATE TABLE subscription (
  user_id TEXT NOT NULL PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  plan TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'ended')),
  current_period_end INTEGER,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  -- Wann das Abo endete (Bereiche sind danach pausiert, nichts wird gelöscht; Aufbewahrung 90 Tage, noch ohne Löschauftrag).
  ended_at INTEGER,
  -- Zeitpunkt des zuletzt angewendeten Ereignisses (ältere Ereignisse werden ignoriert).
  updated_at INTEGER NOT NULL
);

-- Idempotenz der Webhooks: jedes Ereignis des Anbieters höchstens einmal.
CREATE TABLE billing_event (
  id TEXT NOT NULL PRIMARY KEY,
  provider TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
