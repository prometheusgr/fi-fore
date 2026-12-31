-- Migration 078: the day an account was closed (#1888)
-- A closed account keeps its transactions and history; from its close month it leaves current
-- cash, projections, freshness and sync. NULL means open. Reopening sets it back to NULL.

ALTER TABLE accounts ADD COLUMN closed_on TEXT;
