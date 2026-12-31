-- Migration 052: New installs start on first run (#792)
-- Migration 025 marked onboarding done wherever an active budget rule existed,
-- and 009 seeds one on every new database, so a brand-new install never saw
-- first run. A household with no accounts and no transactions has not set up
-- yet; anything else keeps its completed flag.
-- One scalar subquery holding both counts: SQLite 3.53 leaves an unwrapped
-- COUNT() and NOT EXISTS over an empty table mis-evaluated in an UPDATE's WHERE.

UPDATE user_preferences
SET preference_value = 'false',
    updated_at = CURRENT_TIMESTAMP
WHERE preference_key = 'onboarding_completed'
  AND preference_value = 'true'
  AND (
    SELECT account_count + transaction_count = 0
    FROM (
      SELECT
        (SELECT COUNT(*) FROM accounts) AS account_count,
        (SELECT COUNT(*) FROM transactions) AS transaction_count
    )
  );
