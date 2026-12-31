-- Migration 045: one transaction holds one match (#510)
-- Manual matching used to insert without checking the transaction, so a
-- transaction could stay matched to two forecasts. The service now moves the
-- match; this repair keeps the newest row per transaction and drops the rest.
-- No UNIQUE constraint on transaction_id yet: multi-transaction forecasts may
-- change that rule, so the service enforces it for now.

DELETE FROM reconciliation_matches
WHERE id NOT IN (
  SELECT MAX(id)
  FROM reconciliation_matches
  GROUP BY transaction_id
);
