-- Migration 026: Add CSV column mappings table
-- Stores per-account column mapping configurations for importing bank-specific CSV formats


CREATE TABLE IF NOT EXISTS csv_column_mappings (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  mapping_name VARCHAR(200) NOT NULL DEFAULT 'Default',
  date_column INTEGER NOT NULL,
  date_format VARCHAR(50) NOT NULL,
  description_columns TEXT NOT NULL,
  amount_column INTEGER,
  debit_column INTEGER,
  credit_column INTEGER,
  invert_sign BOOLEAN DEFAULT false,
  category_column INTEGER,
  skip_header_rows INTEGER DEFAULT 1,
  bank_url VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, mapping_name)
);

CREATE INDEX IF NOT EXISTS idx_csv_mappings_account ON csv_column_mappings(account_id);
