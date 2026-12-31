-- Migration 051: remember which category buckets fi-fore guessed (#758)
-- 1 = the bucket came from a named default or the Wants fallback; 0 or NULL =
-- the user chose it, which is what every existing mapping is.

ALTER TABLE category_rule_mappings ADD COLUMN assumed INTEGER NOT NULL DEFAULT 0;
