/**
 * AccountRepository.getBatchBalanceDiscrepancies — regression test
 *
 * This query used ANY_VALUE(account), a sqlite-only aggregate function with
 * no SQLite equivalent. It never surfaced in tests because nothing exercised
 * this method against a real (SQLite) database, but it broke the /days view
 * for any real account with transactions since its statement date.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestRepositories,
} = require("./helpers/testDatabase");

describe("AccountRepository.getBatchBalanceDiscrepancies", () => {
  let accountRepo;
  let dbManager;

  before(async () => {
    const testDbPath = getTestDatabasePath("batch-balance-discrepancies");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    const repos = createTestRepositories(dbManager);
    accountRepo = repos.accountRepo;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  it("returns an empty array when no accounts are given", async () => {
    const results = await accountRepo.getBatchBalanceDiscrepancies([]);
    expect(results).to.be.an("array").that.is.empty;
  });

  it("sums transactions since the statement date without throwing (regression for ANY_VALUE)", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (?, ?, ?)",
      [101, "Test Checking", "cash"],
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-15", "Test Checking", "Coffee", -5, "Dining"],
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-20", "Test Checking", "Groceries", -50, "Groceries"],
    );
    // Before the statement date — should be excluded.
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-01", "Test Checking", "Old purchase", -1000, "Merchandise"],
    );

    const results = await accountRepo.getBatchBalanceDiscrepancies([
      {
        id: 101,
        statementDate: "2026-06-10",
        statementBalance: 1000,
      },
    ]);

    expect(results).to.have.lengthOf(1);
    expect(results[0].accountId).to.equal(101);
    expect(results[0].calculated_balance).to.equal(945);
    expect(results[0].balance_discrepancy).to.equal(0);
  });

  it("counts a row stored under a case and space variant of the name, keyed to the account", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (?, ?, ?)",
      [102, "Savings", "cash"],
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-15", "  savings  ", "Interest", 10, "Income"],
    );

    const results = await accountRepo.getBatchBalanceDiscrepancies([
      {
        id: 102,
        statementDate: "2026-06-01",
        statementBalance: 500,
      },
    ]);

    expect(results[0].calculated_balance).to.equal(510);
    expect(results[0].balance_discrepancy).to.equal(0);
  });

  it("handles multiple accounts in a single batch", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (?, ?, ?)",
      [103, "Account A", "cash"],
    );
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (?, ?, ?)",
      [104, "Account B", "cash"],
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-15", "Account A", "Purchase A", -20, "Merchandise"],
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-06-15", "Account B", "Purchase B", -30, "Merchandise"],
    );

    const results = await accountRepo.getBatchBalanceDiscrepancies([
      { id: 103, statementDate: "2026-06-01", statementBalance: 100 },
      { id: 104, statementDate: "2026-06-01", statementBalance: 200 },
    ]);

    const byId = new Map(results.map((r) => [r.accountId, r]));
    expect(byId.get(103).calculated_balance).to.equal(80);
    expect(byId.get(104).calculated_balance).to.equal(170);
  });

  it("returns zero transaction sum for an account with none since its statement date", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (?, ?, ?)",
      [105, "Quiet Account", "cash"],
    );

    const results = await accountRepo.getBatchBalanceDiscrepancies([
      { id: 105, statementDate: "2026-06-01", statementBalance: 300 },
    ]);

    expect(results[0].calculated_balance).to.equal(300);
    expect(results[0].balance_discrepancy).to.equal(0);
  });
});
