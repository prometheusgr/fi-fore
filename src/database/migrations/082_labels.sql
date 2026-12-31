-- Migration 082: custom labels on transactions and forecasts (#1141)
-- name_key is the trimmed, lower-cased name, so one label keeps one spelling (#675); links go by id.
-- A transaction listed in transaction_label_sets shows its own labels, none included; otherwise its matched plan's.

CREATE TABLE IF NOT EXISTS labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transaction_labels (
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, label_id)
);

CREATE INDEX IF NOT EXISTS idx_transaction_labels_label ON transaction_labels(label_id);

CREATE TABLE IF NOT EXISTS transaction_label_sets (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS forecast_labels (
  forecast_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  PRIMARY KEY (forecast_id, label_id)
);

CREATE INDEX IF NOT EXISTS idx_forecast_labels_label ON forecast_labels(label_id);
