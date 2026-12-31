-- Add forecast_month to reconciliation_matches to track which month instance of a forecast was matched
ALTER TABLE reconciliation_matches ADD COLUMN forecast_month TEXT;

-- For existing matches, try to infer the forecast_month from the transaction date
-- This is a best-effort migration for existing data
UPDATE reconciliation_matches 
SET forecast_month = strftime('%Y-%m', t.date)
FROM transactions t
WHERE reconciliation_matches.transaction_id = t.id
AND reconciliation_matches.forecast_month IS NULL;
