-- Migration 071: a monthly forecast can repeat every N months from its target_month (#1362)
-- NULL keeps every existing row as it was: monthly means every month.
ALTER TABLE forecasts ADD COLUMN interval_months INTEGER CHECK (interval_months IS NULL OR interval_months BETWEEN 2 AND 24);
