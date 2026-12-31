-- Migration 084: recurring items the household dismissed from the proposals (#507)
-- Additive only: a new table. proposal_key is account, direction and merchant, so a price change never re-asks.

CREATE TABLE IF NOT EXISTS recurring_proposal_dismissals (
  proposal_key TEXT PRIMARY KEY,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
