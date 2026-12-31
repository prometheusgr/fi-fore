-- Migration 090: how each account's last CSV arrived, so its update source is data, not a guess (#2397)
-- Additive only: NULL for accounts imported before this, which keep the bank-website inference.

ALTER TABLE accounts ADD COLUMN last_import_route TEXT CHECK (last_import_route IN ('bank-browser', 'upload'));
