-- Migration 097: a what-if in the plan counts from the month it was added from, until the month it was taken out (#2467)
-- NULL keeps every existing what-if as it was: in the plan from its own first month to its own last.
ALTER TABLE scenarios ADD COLUMN plan_from TEXT;
ALTER TABLE scenarios ADD COLUMN plan_until TEXT;
