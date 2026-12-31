-- Migration 047: remember a description's category as a rule, and track who set each transaction's category (#535)

-- match_type has no CHECK so a second type ships without a table rebuild; only 'exact' is written today.
CREATE TABLE category_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_type TEXT NOT NULL DEFAULT 'exact',
  pattern TEXT NOT NULL CHECK (TRIM(pattern) != ''),
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_category_rules_pattern ON category_rules(match_type, LOWER(TRIM(pattern)));
CREATE INDEX idx_category_rules_category ON category_rules(category_id);

ALTER TABLE transactions ADD COLUMN category_source TEXT NOT NULL DEFAULT 'bank'
  CHECK (category_source IN ('bank', 'rule', 'user'));

-- Case-only differences came from migration 046 respelling categories, not from the user.
UPDATE transactions
SET category_source = 'user'
WHERE LOWER(TRIM(category)) IS NOT LOWER(TRIM(original_category));
