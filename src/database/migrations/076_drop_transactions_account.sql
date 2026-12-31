-- migration: blocked-while=SELECT 1 FROM transactions WHERE account_id IS NULL AND TRIM(COALESCE(account, '')) <> '' LIMIT 1
-- migration: blocked-reason=Some transactions name an account that doesn't exist; create it from the notice on Accounts and the name is kept.
-- Migration 076: transactions name their account only by key; waits while a stored name has no account (owner, 2026-11-23, #1724)

DROP TRIGGER IF EXISTS trg_transactions_account_id_on_insert;
DROP TRIGGER IF EXISTS trg_transactions_account_id_on_account_change;
DROP TRIGGER IF EXISTS trg_accounts_claim_transactions_on_insert;
DROP TRIGGER IF EXISTS trg_accounts_claim_transactions_on_rename;
DROP TRIGGER IF EXISTS trg_accounts_relink_transactions_on_delete;

DROP INDEX IF EXISTS idx_transactions_account;
DROP INDEX IF EXISTS idx_transactions_account_date;
DROP INDEX IF EXISTS idx_transactions_account_key_date;
DROP INDEX IF EXISTS idx_transactions_account_external_id;
DROP INDEX IF EXISTS idx_transactions_account_id_external_id;

ALTER TABLE transactions DROP COLUMN account;

-- Two copies of one provider id on an account (a pre-073 spelling twin) both stay; the later one gives up the id.
UPDATE transactions
SET external_id = NULL
WHERE external_id IS NOT NULL AND account_id IS NOT NULL
  AND id NOT IN (SELECT MIN(id) FROM transactions WHERE external_id IS NOT NULL AND account_id IS NOT NULL GROUP BY account_id, external_id);

-- A provider's id is unique per account, the backstop for two syncs racing past the stored-id lookup (#233).
CREATE UNIQUE INDEX idx_transactions_account_id_external_id
  ON transactions(account_id, external_id)
  WHERE external_id IS NOT NULL;
