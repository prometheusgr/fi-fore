-- Migration 040: A forecast's matches are deleted with it (#373)
-- forecasts.id has no AUTOINCREMENT, so SQLite reuses a deleted id and a new
-- forecast inherited the old one's orphan match. SQLite cannot add a foreign
-- key in place, so the table is rebuilt; orphans are dropped first.

DELETE FROM reconciliation_matches
WHERE forecast_item_id NOT IN (SELECT id FROM forecasts);

CREATE TABLE reconciliation_matches_new (
  id INTEGER PRIMARY KEY,
  forecast_item_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  transaction_id INTEGER NOT NULL,
  match_type TEXT NOT NULL CHECK (match_type IN ('manual', 'auto', 'suggested')),
  match_confidence INTEGER,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  forecast_month TEXT,
  UNIQUE(forecast_item_id, transaction_id)
);

INSERT INTO reconciliation_matches_new
  (id, forecast_item_id, transaction_id, match_type, match_confidence, notes, created_at, updated_at, forecast_month)
SELECT id, forecast_item_id, transaction_id, match_type, match_confidence, notes, created_at, updated_at, forecast_month
FROM reconciliation_matches;

DROP TABLE reconciliation_matches;
ALTER TABLE reconciliation_matches_new RENAME TO reconciliation_matches;

CREATE INDEX idx_reconciliation_forecast ON reconciliation_matches(forecast_item_id);
CREATE INDEX idx_reconciliation_transaction ON reconciliation_matches(transaction_id);
CREATE INDEX idx_reconciliation_type ON reconciliation_matches(match_type);
