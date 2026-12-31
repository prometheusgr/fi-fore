-- Migration 073: transactions.account_id from the stored name, exact first, else lowest id; unmatched stays NULL (#1724)

ALTER TABLE transactions ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;

UPDATE transactions
SET account_id = (
  SELECT a.id FROM accounts a
  WHERE LOWER(TRIM(a.name)) = LOWER(TRIM(transactions.account))
  ORDER BY a.name = transactions.account DESC, a.id
  LIMIT 1
)
WHERE TRIM(COALESCE(account, '')) <> '';

CREATE INDEX IF NOT EXISTS idx_transactions_account_id_date ON transactions(account_id, date);

CREATE TRIGGER IF NOT EXISTS trg_transactions_account_id_on_insert
AFTER INSERT ON transactions
WHEN NEW.account_id IS NULL AND TRIM(COALESCE(NEW.account, '')) <> ''
BEGIN
  UPDATE transactions
  SET account_id = (
    SELECT a.id FROM accounts a
    WHERE LOWER(TRIM(a.name)) = LOWER(TRIM(NEW.account))
    ORDER BY a.name = NEW.account DESC, a.id
    LIMIT 1
  )
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_transactions_account_id_on_account_change
AFTER UPDATE OF account ON transactions
WHEN NEW.account IS NOT OLD.account
BEGIN
  UPDATE transactions
  SET account_id = (
    SELECT a.id FROM accounts a
    WHERE TRIM(COALESCE(NEW.account, '')) <> '' AND LOWER(TRIM(a.name)) = LOWER(TRIM(NEW.account))
    ORDER BY a.name = NEW.account DESC, a.id IS NEW.account_id DESC, a.id
    LIMIT 1
  )
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_accounts_claim_transactions_on_insert
AFTER INSERT ON accounts
BEGIN
  UPDATE transactions
  SET account_id = NEW.id
  WHERE TRIM(NEW.name) <> '' AND LOWER(TRIM(account)) = LOWER(TRIM(NEW.name))
    AND (account_id IS NULL OR account = NEW.name);
END;

CREATE TRIGGER IF NOT EXISTS trg_accounts_claim_transactions_on_rename
AFTER UPDATE OF name ON accounts
WHEN NEW.name IS NOT OLD.name
BEGIN
  UPDATE transactions
  SET account_id = NEW.id
  WHERE TRIM(NEW.name) <> '' AND LOWER(TRIM(account)) = LOWER(TRIM(NEW.name))
    AND (account_id IS NULL OR account = NEW.name);
END;

-- Before the delete, so the foreign key's SET NULL finds nothing left to clear.
CREATE TRIGGER IF NOT EXISTS trg_accounts_relink_transactions_on_delete
BEFORE DELETE ON accounts
BEGIN
  UPDATE transactions
  SET account_id = (
    SELECT a.id FROM accounts a
    WHERE a.id <> OLD.id AND TRIM(COALESCE(transactions.account, '')) <> ''
      AND LOWER(TRIM(a.name)) = LOWER(TRIM(transactions.account))
    ORDER BY a.name = transactions.account DESC, a.id
    LIMIT 1
  )
  WHERE account_id = OLD.id;
END;
