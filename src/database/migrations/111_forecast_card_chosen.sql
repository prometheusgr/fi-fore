-- Migration 111: once the household picks a plan item's card, None included, the wording rule no longer reads it (#2731)
-- An item already saved for a card was chosen; the rest stay with their words. A deleted card leaves the choice: no card.
ALTER TABLE forecasts ADD COLUMN card_chosen INTEGER NOT NULL DEFAULT 0;
UPDATE forecasts SET card_chosen = 1 WHERE card_account_id IS NOT NULL;
