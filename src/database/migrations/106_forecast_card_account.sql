-- Migration 106: a cash plan item can pay a card, so it stands in for that card's inferred payment whatever its wording (#1908)
-- NULL keeps every existing row as it was: the wording rule still reads them.
ALTER TABLE forecasts ADD COLUMN card_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
