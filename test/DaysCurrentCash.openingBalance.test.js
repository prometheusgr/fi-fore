// Days current cash counts the bank's opening balance, so it equals the sidebar totals (#1109).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
const { buildAccountBalances } = require("../dist/utils/accountBalances");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Days current cash includes the bank opening balance (#1109)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  const month = getCurrentMonth();
  const priorMonth = addMonths(month, -1);
  const accountTypes = ["cash", "credit", "investment"];

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("days-current-cash-opening"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM bank_balance_snapshots");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Bank Cash', 'cash'),
      (2, 'Anchored', 'cash'),
      (3, 'Hand Imported', 'cash'),
      (4, 'Bank Card', 'credit'),
      (5, 'Brokerage', 'investment')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${priorMonth}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Bank Cash')) ORDER BY name = 'Bank Cash' DESC, id LIMIT 1), 'Rent', -600, 'Housing'),
      ('${priorMonth}-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Anchored')) ORDER BY name = 'Anchored' DESC, id LIMIT 1), 'Coffee', -10, 'Food'),
      ('${priorMonth}-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Hand Imported')) ORDER BY name = 'Hand Imported' DESC, id LIMIT 1), 'Pay', 50, 'Income'),
      ('${priorMonth}-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Bank Card')) ORDER BY name = 'Bank Card' DESC, id LIMIT 1), 'Shoes', -80, 'Shopping'),
      ('${priorMonth}-09', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Brokerage')) ORDER BY name = 'Brokerage' DESC, id LIMIT 1), 'Dividend', 20, 'Income')
    `);
    await dbManager.runAsync(
      `INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (2, '${priorMonth}-01', 300)`,
    );
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES
      (1, '${priorMonth}-10', 1400, '${priorMonth}-10', 2000, 0),
      (2, '${priorMonth}-10', 290, '${priorMonth}-10', 5000, 0),
      (4, '${priorMonth}-10', -580, '${priorMonth}-10', -500, 0),
      (5, '${priorMonth}-10', 10020, '${priorMonth}-10', 10000, 0)
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const sidebarTotals = async () => {
    const summary = await services.accountService.getAccountSummary();
    const total = (type) => summary.groups.find((g) => g.type === type).total;
    return { cash: total("cash"), credit: total("credit"), investment: total("investment") };
  };

  const daysCurrentCash = async (focusMonth) => {
    const summary = await services.monthlySummaryService.getUnifiedMonthlySummary({
      accountTypes,
      priorMonthCount: 0,
      futureMonthCount: 0,
      focusMonth,
    });
    const balances = buildAccountBalances(summary, focusMonth);
    return {
      cash: balances.cash.actual,
      credit: balances.credit.actual,
      investment: balances.investment.actual,
    };
  };

  it("the current month's current cash equals the sidebar Cash / Credit / Investment totals", async () => {
    const sidebar = await sidebarTotals();

    expect(sidebar).to.deep.equal({ cash: 1740, credit: -580, investment: 10020 });
    expect(await daysCurrentCash(month)).to.deep.equal(sidebar);
  });

  it("a closed month's current cash counts the opening balance too", async () => {
    expect(await daysCurrentCash(priorMonth)).to.deep.equal(await sidebarTotals());
  });

  it("the cash the month started with counts the opening balance", async () => {
    const started = await services.accountService.getEndOfMonthCashBalance(priorMonth);

    expect(started).to.equal(1740);
  });
});
