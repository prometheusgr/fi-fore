-- Migration 075: names link by key from here on; stored names stop being kept in step, so the triggers stop trusting them (#1724, #1799)

-- A renamed account's rows keep their old stored name; only unlinked rows may be claimed by name now.
DROP TRIGGER IF EXISTS trg_accounts_claim_transactions_on_insert;
CREATE TRIGGER trg_accounts_claim_transactions_on_insert
AFTER INSERT ON accounts
BEGIN
  UPDATE transactions
  SET account_id = NEW.id
  WHERE account_id IS NULL AND TRIM(NEW.name) <> '' AND LOWER(TRIM(account)) = LOWER(TRIM(NEW.name));
END;

DROP TRIGGER IF EXISTS trg_accounts_claim_transactions_on_rename;
CREATE TRIGGER trg_accounts_claim_transactions_on_rename
AFTER UPDATE OF name ON accounts
WHEN NEW.name IS NOT OLD.name
BEGIN
  UPDATE transactions
  SET account_id = NEW.id
  WHERE account_id IS NULL AND TRIM(NEW.name) <> '' AND LOWER(TRIM(account)) = LOWER(TRIM(NEW.name));
END;

-- The foreign key's ON DELETE SET NULL is enough: relinking by a possibly stale stored name could pick the wrong account.
DROP TRIGGER IF EXISTS trg_accounts_relink_transactions_on_delete;

-- Tab, CR, NBSP and other Unicode padding never matched SQLite's TRIM, so such names never linked.
UPDATE OR IGNORE accounts
SET name = TRIM(name, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279))
WHERE name <> TRIM(name, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279)) AND TRIM(name, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279)) <> '';

-- A trimmed name can repeat a provider id stored under it; the later copy gives up the id, both rows stay.
UPDATE transactions
SET external_id = NULL
WHERE account_id IS NULL AND external_id IS NOT NULL AND account <> TRIM(account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279))
  AND EXISTS (
    SELECT 1 FROM transactions o
    WHERE o.id <> transactions.id AND o.external_id = transactions.external_id
      AND (o.account_id IS NOT NULL OR o.account = TRIM(o.account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279)) OR o.id < transactions.id)
      AND (CASE WHEN o.account_id IS NULL THEN TRIM(o.account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279)) ELSE o.account END) = TRIM(transactions.account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279))
  );

UPDATE transactions
SET account = TRIM(account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279))
WHERE account_id IS NULL AND account IS NOT NULL AND account <> TRIM(account, ' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279));
