/**
 * #1354: Days shows forecasted income in the Categories section, as its own result,
 * so the spend consumers of getCategoryReconciliation stay untouched.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("ReconciliationService.getIncomeCategoryReconciliation - income on Days", () => {
  let dbManager;
  let service;

  const byName = (rows, name) => rows.find((row) => row.category === name);

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("income-categories"));
    service = createTestServices(dbManager).reconciliationService;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Salary', 1),
      (3, 'Rental', 1),
      (4, 'Expenses', NULL),
      (5, 'Groceries', 4)
    `);
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type, notes) VALUES
      (1, 'Salary', 3000, 'once', '${MONTH}', 'transaction', 'Pay'),
      (2, 'Rental', 800, 'once', '${MONTH}', 'transaction', 'Tenant'),
      (3, 'Income', 25, 'once', '${MONTH}', 'transaction', 'Interest'),
      (4, 'Groceries', -400, 'once', '${MONTH}', 'transaction', 'Food')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed) VALUES
      (1, '${MONTH}-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Payroll', 2900, 'Salary', 0),
      (2, '${MONTH}-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Market', -380, 'Groceries', 0)
    `);
    await service.createMatch(1, 1);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("lists each income category with plan and what arrived", async () => {
    const income = await service.getIncomeCategoryReconciliation(MONTH);

    const salary = byName(income, "Salary");
    expect(salary.forecasted_total).to.equal(3000);
    expect(salary.actual_total).to.equal(2900);
    expect(salary.open_count).to.equal(0);
    expect(salary.transactions.map((t) => t.status)).to.deep.equal(["matched"]);

    const rental = byName(income, "Rental");
    expect(rental.forecasted_total).to.equal(800);
    expect(rental.actual_total).to.equal(0);
    expect(rental.open_count).to.equal(1);
    expect(rental.forecasts.map((f) => f.status)).to.deep.equal(["open"]);
  });

  it("lists the Income category's own items as a row beside its children", async () => {
    const income = await service.getIncomeCategoryReconciliation(MONTH);

    expect(income.map((row) => row.category).sort()).to.deep.equal(["Income", "Rental", "Salary"]);
    const own = byName(income, "Income");
    expect(own.forecasted_total).to.equal(25);
    expect(own.children).to.equal(undefined);
    expect(own.category_id).to.equal(1);
  });

  it("holds no spending categories", async () => {
    const income = await service.getIncomeCategoryReconciliation(MONTH);

    expect(byName(income, "Groceries")).to.equal(undefined);
    expect(byName(income, "Expenses")).to.equal(undefined);
  });

  it("leaves the spend result unchanged", async () => {
    const spend = await service.getCategoryReconciliation(MONTH);

    expect(spend.map((row) => row.category)).to.deep.equal(["Expenses"]);
    expect(spend[0].forecasted_total).to.equal(-400);
    expect(spend[0].actual_total).to.equal(-380);
  });

  it("is empty for a household with no Income category", async () => {
    await dbManager.runAsync("DELETE FROM forecasts WHERE category IN ('Salary', 'Rental', 'Income')");
    await dbManager.runAsync("DELETE FROM transactions WHERE category = 'Salary'");
    await dbManager.runAsync("DELETE FROM categories WHERE id IN (1, 2, 3)");

    expect(await service.getIncomeCategoryReconciliation(MONTH)).to.deep.equal([]);
  });
  describe("deposits not yet due (#2314)", () => {
    const rentalForecast = async (today) =>
      byName(await service.getIncomeCategoryReconciliation(MONTH, undefined, undefined, today), "Rental").forecasts[0];

    it("marks an open deposit with no payment history as not yet due in the month in progress", async () => {
      expect((await rentalForecast("2025-01-07")).not_yet_due).to.equal(true);
    });

    it("marks an open deposit past its usual day as due", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed) VALUES
        (3, '2024-12-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', 800, 'Rental', 0)
      `);
      await service.createMatch(2, 3);

      expect((await rentalForecast("2025-01-07")).not_yet_due).to.equal(false);
      expect((await rentalForecast("2025-01-02")).not_yet_due).to.equal(true);
    });

    it("never marks an open deposit of a closed month as not yet due", async () => {
      expect((await rentalForecast("2025-02-10")).not_yet_due).to.equal(false);
    });

    it("marks an open deposit of a coming month as not yet due", async () => {
      expect((await rentalForecast("2024-12-20")).not_yet_due).to.equal(true);
    });

    it("leaves matched deposits and a call without today unmarked", async () => {
      const income = await service.getIncomeCategoryReconciliation(MONTH, undefined, undefined, "2025-01-07");
      expect(byName(income, "Salary").forecasts[0].not_yet_due).to.equal(undefined);
      expect((await rentalForecast(undefined)).not_yet_due).to.equal(undefined);
    });
  });
});
