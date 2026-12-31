/**
 * #689: a statement opening adjustment lands in the account's own first
 * month, never in a month before the account existed.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Monthly balances: statement opening adjustment month (#689)", function () {
  this.timeout(15000);

  let dbManager;
  let accountService;

  const cashAt = (balances, month) =>
    balances.find((b) => b.month === month && b.account_type === "cash")
      .balance;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("opening-adjustment-month"),
    );
    accountService = createTestServices(dbManager).accountService;
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Old', 'cash'), (2, 'New', 'cash')",
    );
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Old')) ORDER BY name = 'Old' DESC, id LIMIT 1), 'Spend', -10, 'Food'),
      ('2026-03-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('New')) ORDER BY name = 'New' DESC, id LIMIT 1), 'Spend', -20, 'Food')
    `);
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (2, '2026-03-31', 480)",
    );
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("keeps a later account's opening balance out of months before its first transaction", async () => {
    const balances = await accountService.getMonthlyBalancesByType();

    expect(cashAt(balances, "2026-01")).to.equal(-10);
    // New: statement 480 at 2026-03-31 with -20 before it => opening 500 in March
    expect(cashAt(balances, "2026-03")).to.equal(-10 + 480);
  });
});
