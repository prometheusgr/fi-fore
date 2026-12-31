-- Migration 048: keep the category a rule replaced so undo survives a rename (#707)

ALTER TABLE transactions ADD COLUMN pre_rule_category TEXT;
