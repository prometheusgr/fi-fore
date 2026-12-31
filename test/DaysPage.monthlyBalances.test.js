/**
 * #690: /days scans the monthly balance list once per request and hands it to
 * both consumers — the monthly summary and the prior-month cash balance.
 */

const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("/days monthly balances (#690)", function () {
  this.timeout(15000);

  let dbManager;
  let testServices;
  let accountService;
  let monthlySummaryService;
  let scanSpy;

  const accountTypes = ["cash", "credit", "investment"];

  before(async () => {
    const testDbPath = getTestDatabasePath("days-monthly-balances");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    accountService = testServices.accountService;
    monthlySummaryService = testServices.monthlySummaryService;

    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')",
    );
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Opening Balance', 1000, 'Income'),
      ('2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -200, 'Food'),
      ('2026-02-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -150, 'Food')
    `);
    await dbManager.runAsync(
      "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Income', NULL), (2, 'Food', NULL)",
    );
  });

  beforeEach(() => {
    scanSpy = sinon.spy(accountService, "getMonthlyBalancesByType");
  });

  afterEach(() => {
    scanSpy.restore();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("feeds both consumers from one scan", async () => {
    const month = getCurrentMonth();
    const priorMonth = addMonths(month, -1);
    const reconciliation =
      await testServices.reconciliationService.getMonthlyReconciliation(
        month,
        accountTypes,
      );

    // The sequence /days runs: scan once, then hand the list to both readers.
    const monthlyBalances = await accountService.getMonthlyBalancesByType();
    await accountService.getEndOfMonthCashBalance(priorMonth, monthlyBalances);
    await monthlySummaryService.getUnifiedMonthlySummary({
      accountTypes,
      priorMonthCount: 0,
      futureMonthCount: 0,
      focusMonth: month,
      currentMonthReconciliation: reconciliation,
      monthlyBalances,
    });

    expect(scanSpy.callCount, "monthly balance scans in one request").to.equal(
      1,
    );
  });

  it("uses the supplied list instead of scanning again", async () => {
    const month = getCurrentMonth();
    const monthlyBalances = await accountService.getMonthlyBalancesByType();
    scanSpy.resetHistory();

    await accountService.getEndOfMonthCashBalance(month, monthlyBalances);
    await monthlySummaryService.getUnifiedMonthlySummary({
      accountTypes,
      priorMonthCount: 0,
      futureMonthCount: 0,
      focusMonth: month,
      monthlyBalances,
    });

    expect(scanSpy.callCount).to.equal(0);
  });

  it("still returns null for a month that has not ended", async () => {
    const futureMonth = addMonths(getCurrentMonth(), 1);

    const balance = await accountService.getEndOfMonthCashBalance(
      futureMonth,
      [],
    );

    expect(balance).to.equal(null);
    expect(scanSpy.callCount, "no scan for an unclosed month").to.equal(0);
  });

  it("still scans when no list is supplied", async () => {
    await accountService.getEndOfMonthCashBalance(getCurrentMonth());

    expect(scanSpy.callCount).to.equal(1);
  });
});
