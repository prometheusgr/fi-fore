-- Migration 028: Remove FK constraint from csv_column_mappings
-- Avoids constraint errors when updating the parent accounts table.

DROP TABLE IF EXISTS csv_column_mappings_new;

CREATE TABLE csv_column_mappings_new (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  mapping_name VARCHAR(200) NOT NULL DEFAULT 'Default',
  date_column INTEGER NOT NULL,
  date_format VARCHAR(50) NOT NULL,
  description_columns TEXT NOT NULL,
  amount_column INTEGER,
  debit_column INTEGER,
  credit_column INTEGER,
  invert_sign BOOLEAN DEFAULT false,
  category_column INTEGER,
  type_indicator_column INTEGER,
  skip_header_rows INTEGER DEFAULT 1,
  bank_url VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, mapping_name)
);

INSERT INTO csv_column_mappings_new (
  id, account_id, mapping_name, date_column, date_format, description_columns,
  amount_column, debit_column, credit_column, invert_sign, category_column,
  type_indicator_column, skip_header_rows, bank_url, created_at, updated_at
)
SELECT
  id, account_id, mapping_name, date_column, date_format, description_columns,
  amount_column, debit_column, credit_column, invert_sign, category_column,
  type_indicator_column, skip_header_rows, bank_url, created_at, updated_at
FROM csv_column_mappings;

DROP TABLE csv_column_mappings;

ALTER TABLE csv_column_mappings_new RENAME TO csv_column_mappings;

CREATE INDEX IF NOT EXISTS idx_csv_mappings_account ON csv_column_mappings(account_id);
