const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("Uncategorized deposits count as income in the monthly summary (#1484)", () => {
  let dbManager;
  let service;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("uncategorized-income"));
    const services = createTestServices(dbManager);
    service = services.reconciliationService;
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Groceries', NULL), (4, 'Uncategorized', NULL)
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
      (1, '2026-09-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 3100.98, 'Uncategorized'),
      (2, '2026-09-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 3200.77, 'Uncategorized'),
      (3, '2026-09-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit', 12000.92, ''),
      (4, '2026-09-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Side gig', 300, 'Salary'),
      (5, '2026-09-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Market', -250, 'Groceries'),
      (6, '2026-09-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Mystery charge', -40, 'Uncategorized'),
      (7, '2026-08-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Market', -100, 'Groceries'),
      (8, '2026-08-09', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Market refund', 30, 'Groceries')
    `);
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
      (1, 'Uncategorized', 5000, 'once', '2026-09', 'Bonus'),
      (2, 'Salary', 3100.98, 'once', '2026-10', 'October pay')
    `);
    await services.reconciliationRepo.createMatch(2, 1, 'manual', 100, null, '2026-10');
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("counts positive Uncategorized transactions in income, not expenses", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-09");

    expect(summary.total_actual_income).to.be.closeTo(300 + 3100.98 + 3200.77 + 12000.92, 0.001);
    expect(summary.total_actual_expenses).to.be.closeTo(-290, 0.001);
  });

  it("nets a refund tagged to an expense category against that category (#1502)", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-08");

    expect(summary.total_actual_expenses).to.be.closeTo(-70, 0.001);
    expect(summary.total_actual_income).to.equal(0);
  });

  it("exposes the uncategorized amount counted in income", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-09");

    expect(summary.uncategorized_income).to.be.closeTo(3100.98 + 3200.77 + 12000.92, 0.001);
  });

  it("leaves net unchanged", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-09");

    expect(summary.net_actual).to.be.closeTo(300 + 3100.98 + 3200.77 + 12000.92 - 290, 0.001);
  });

  it("plans an uncategorized positive forecast as income, like its actuals", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-09");

    expect(summary.total_forecasted_income).to.be.closeTo(5000, 0.001);
    expect(summary.total_forecasted_expenses).to.be.closeTo(0, 0.001);
  });

  it("explains an uncategorized deposit matched across the month edge under Income", async () => {
    const { summary } = await service.getMonthlyReconciliation("2026-09");

    expect(summary.cross_month_matches.map((m) => [m.flow, m.amount])).to.deep.equal([["income", 3100.98]]);
  });
});
