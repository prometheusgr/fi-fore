-- Migration 105: a loan's maturity month, entered directly on loan setup (#2729)
-- YYYY-MM; term_years already exists from migration 103 and stays optional context.

ALTER TABLE loans ADD COLUMN maturity_month TEXT CHECK (maturity_month IS NULL OR maturity_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]');
