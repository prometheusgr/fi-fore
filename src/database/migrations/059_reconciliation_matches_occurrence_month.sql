-- Migration 059: a match records which occurrence of the forecast it settles (#447)
-- An occurrence is (forecast, month it was due). A recurring forecast delayed into
-- a month sits beside that month's own occurrence, so forecast_month (where the
-- match is shown) can no longer tell them apart. Existing matches settled the
-- forecast's own occurrence in the month they are shown.
ALTER TABLE reconciliation_matches ADD COLUMN occurrence_month TEXT;

UPDATE reconciliation_matches
SET occurrence_month = COALESCE(
  forecast_month,
  (SELECT substr(t.date, 1, 7) FROM transactions t WHERE t.id = reconciliation_matches.transaction_id)
);
