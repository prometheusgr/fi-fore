const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const ACCOUNT_ID_VERSION = 73;

async function migratedTo(db, version) {
  await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: version });
}

function accountIds(db) {
  return Object.fromEntries(
    db.prepare("SELECT id, account_id FROM transactions ORDER BY id").all().map((r) => [r.id, r.account_id]),
  );
}

describe("Migration 073: transactions.account_id (#1724)", function () {
  this.timeout(30000);

  let db;
  beforeEach(() => {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
  });
  afterEach(() => db.close());

  it("backfills the key from the case- and space-blind name match and leaves orphans NULL", async () => {
    await migratedTo(db, ACCOUNT_ID_VERSION - 1);
    db.exec(`
      INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Visa Card', 'credit');
      INSERT INTO transactions (id, date, account, description, amount, category) VALUES
        (10, '2026-01-01', 'Checking', 'Exact', 1, 'X'),
        (11, '2026-01-02', 'CHECKING', 'Mixed case', 1, 'X'),
        (12, '2026-01-03', '  visa card ', 'Padded', -1, 'X'),
        (13, '2026-01-04', 'Old Savings', 'Orphan', 5, 'X'),
        (14, '2026-01-05', '', 'Account-less', 5, 'X'),
        (15, '2026-01-06', NULL, 'Null account', 5, 'X');
    `);

    await migratedTo(db, ACCOUNT_ID_VERSION);

    expect(accountIds(db)).to.deep.equal({ 10: 1, 11: 1, 12: 2, 13: null, 14: null, 15: null });
    expect(db.prepare("SELECT account FROM transactions WHERE id = 13").get().account).to.equal("Old Savings");
  });

  it("links case twins to the exact-name account, else the lowest id", async () => {
    await migratedTo(db, ACCOUNT_ID_VERSION - 1);
    db.exec(`
      INSERT INTO accounts (id, name, account_type) VALUES (5, 'joint', 'cash'), (3, 'Joint', 'credit');
      INSERT INTO transactions (id, date, account, description, amount, category) VALUES
        (20, '2026-01-01', 'joint', 'Exact lower', 1, 'X'),
        (21, '2026-01-01', 'Joint', 'Exact upper', 1, 'X'),
        (22, '2026-01-01', 'JOINT', 'Neither', 1, 'X');
    `);

    await migratedTo(db, ACCOUNT_ID_VERSION);

    expect(accountIds(db)).to.deep.equal({ 20: 5, 21: 3, 22: 3 });
  });

  it("indexes the key for account-driven joins", async () => {
    await migratedTo(db, ACCOUNT_ID_VERSION);
    const plan = db
      .prepare("EXPLAIN QUERY PLAN SELECT a.id, MAX(t.date) FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id GROUP BY a.id")
      .all()
      .map((r) => r.detail)
      .join("\n");
    expect(plan).to.match(/SEARCH t USING (COVERING )?INDEX idx_transactions_account_id_date \(account_id=\?\)/);
  });

  describe("keeps the key in step while the account name is still stored", () => {
    beforeEach(async () => {
      await migratedTo(db, ACCOUNT_ID_VERSION);
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Visa Card', 'credit')");
    });

    it("a new row gets the key of the account it names", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (30, '2026-02-01', ' checking', 'New', 1, 'X'), (31, '2026-02-01', 'Nobody', 'Orphan', 1, 'X')");
      expect(accountIds(db)).to.deep.equal({ 30: 1, 31: null });
    });

    it("a row given an explicit key keeps it", () => {
      db.exec("INSERT INTO transactions (id, date, account, account_id, description, amount, category) VALUES (32, '2026-02-01', 'Checking', 2, 'Explicit', 1, 'X')");
      expect(accountIds(db)).to.deep.equal({ 32: 2 });
    });

    it("changing a row's account name relinks it", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (33, '2026-02-01', '', 'Claim me', 1, 'X')");
      db.exec("UPDATE transactions SET account = 'Visa Card' WHERE id = 33");
      expect(accountIds(db)).to.deep.equal({ 33: 2 });
    });

    it("creating an account claims the orphans that name it", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (34, '2026-02-01', ' old savings ', 'Orphan', 1, 'X')");
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (7, 'Old Savings', 'investment')");
      expect(accountIds(db)).to.deep.equal({ 34: 7 });
    });

    it("renaming an account keeps its rows and claims orphans under the new name", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (35, '2026-02-01', 'Checking', 'Linked', 1, 'X'), (36, '2026-02-01', 'Everyday', 'Orphan', 1, 'X')");
      db.exec("UPDATE accounts SET name = 'Everyday' WHERE id = 1");
      expect(accountIds(db)).to.deep.equal({ 35: 1, 36: 1 });
    });

    it("deleting an account relinks a row keyed to it by the name the row stores", () => {
      db.exec("INSERT INTO transactions (id, date, account, account_id, description, amount, category) VALUES (39, '2026-02-01', 'Checking', 2, 'Explicit', 1, 'X')");
      db.exec("DELETE FROM accounts WHERE id = 2");
      expect(accountIds(db)).to.deep.equal({ 39: 1 });
    });

    it("a case-only edit of a row's account moves it to the exact-name twin", () => {
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (9, 'checking', 'credit')");
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (40, '2026-02-01', 'Checking', 'Edited', 1, 'X')");
      expect(accountIds(db)).to.deep.equal({ 40: 1 });
      db.exec("UPDATE transactions SET account = 'checking' WHERE id = 40");
      expect(accountIds(db)).to.deep.equal({ 40: 9 });
    });

    it("creating the exact-name account takes its rows from a case twin", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (41, '2026-02-01', 'CHECKING', 'Shouty', 1, 'X'), (42, '2026-02-01', 'Checking', 'Exact', 1, 'X')");
      expect(accountIds(db)).to.deep.equal({ 41: 1, 42: 1 });
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (10, 'CHECKING', 'cash')");
      expect(accountIds(db)).to.deep.equal({ 41: 10, 42: 1 });
    });

    it("an account with a blank name claims no account-less rows", () => {
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (43, '2026-02-01', '', 'Blank', 1, 'X'), (44, '2026-02-01', '  ', 'Spaces', 1, 'X')");
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (11, '  ', 'cash')");
      db.exec("UPDATE accounts SET name = '' WHERE id = 11");
      expect(accountIds(db)).to.deep.equal({ 43: null, 44: null });
    });

    it("a row edited to a blank account, or left by a deleted account, never links to a blank-named one", () => {
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (12, '  ', 'cash'), (13, 'Spare', 'cash')");
      db.exec("INSERT INTO transactions (id, date, account, description, amount, category) VALUES (45, '2026-02-01', 'Checking', 'Edited', 1, 'X'), (46, '2026-02-01', '', 'Keyed blank', 1, 'X')");
      db.exec("UPDATE transactions SET account_id = 13 WHERE id = 46");
      db.exec("UPDATE transactions SET account = '' WHERE id = 45");
      db.exec("DELETE FROM accounts WHERE id = 13");
      expect(accountIds(db)).to.deep.equal({ 45: null, 46: null });
    });

    it("deleting an account unlinks its rows, or relinks them to a case twin", () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (8, 'visa card', 'cash');
        INSERT INTO transactions (id, date, account, description, amount, category) VALUES
          (37, '2026-02-01', 'Checking', 'Loses account', 1, 'X'),
          (38, '2026-02-01', 'visa card', 'Has a twin', 1, 'X');
      `);
      expect(accountIds(db)).to.deep.equal({ 37: 1, 38: 8 });
      db.exec("DELETE FROM accounts WHERE id IN (1, 8)");
      expect(accountIds(db)).to.deep.equal({ 37: null, 38: 2 });
    });
  });
});
