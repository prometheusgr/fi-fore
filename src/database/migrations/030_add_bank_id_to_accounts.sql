-- Migration 030: Add bank_id to accounts
-- Links each account to a bank institution (nullable — not all accounts have an associated bank)

ALTER TABLE accounts ADD COLUMN bank_id INTEGER;
