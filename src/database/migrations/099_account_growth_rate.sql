-- Migration 099: a growth rate of the account's own, % a year (#2580)
-- Additive only: NULL grows at its kind's default, the Savings interest or Investments growth setting.
-- 0 to 20, the Investments setting's own range.

ALTER TABLE accounts ADD COLUMN growth_rate REAL CHECK (growth_rate IS NULL OR (growth_rate >= 0 AND growth_rate <= 20));
