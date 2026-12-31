-- Migration 094: each file import's added rows, as stored then, so Undo removes exactly them (#1114)
-- Additive only: two new tables. Imports before this have no batch and can't be undone.

CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  undone_at TIMESTAMP
);

-- A row that differs from its copy here was changed after the import.
CREATE TABLE IF NOT EXISTS import_batch_rows (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  description TEXT,
  amount REAL NOT NULL,
  category TEXT,
  account_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_import_batch_rows_batch ON import_batch_rows(batch_id);
