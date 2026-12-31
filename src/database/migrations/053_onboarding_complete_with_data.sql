-- Migration 053: A household that has imported data is past first run (#792)
-- 052 sends an empty household to first run. One that already holds transactions
-- has done that step, whatever its preference says, so it must not be sent back.
-- The count is materialised in a scalar subquery first, as in 052.

UPDATE user_preferences
SET preference_value = 'true',
    updated_at = CURRENT_TIMESTAMP
WHERE preference_key = 'onboarding_completed'
  AND preference_value <> 'true'
  AND (
    SELECT has_transactions
    FROM (
      SELECT (SELECT COUNT(*) FROM transactions) > 0 AS has_transactions
    )
  );
