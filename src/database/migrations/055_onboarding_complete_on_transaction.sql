-- Migration 055: The first transaction ends first run, whichever route writes it (#792, #821)
-- A trigger sits where transactions are written, so it shares the writer's SQL
-- transaction (a rollback takes the flag too) and no other write does the check.

CREATE TRIGGER IF NOT EXISTS trg_transactions_complete_onboarding
AFTER INSERT ON transactions
BEGIN
  UPDATE user_preferences
  SET preference_value = 'true',
      updated_at = CURRENT_TIMESTAMP
  WHERE preference_key = 'onboarding_completed'
    AND preference_value <> 'true';
END;
