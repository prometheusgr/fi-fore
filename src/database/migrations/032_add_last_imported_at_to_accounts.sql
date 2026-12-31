-- Add last_imported_at to track when an import was last attempted for each account
ALTER TABLE accounts ADD COLUMN last_imported_at TIMESTAMP;
