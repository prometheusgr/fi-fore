/**
 * #1091: each category exposes its own category budget (id, amount,
 * frequency, delayed/cancelled state) so the Categories section can mark it.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { isActiveBudget } = require("../dist/models/Reconciliation");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("ReconciliationService.getCategoryReconciliation - category budget", () => {
  let dbManager;
  let service;

  const find = (categories, name) => {
    for (const cat of categories) {
      if (cat.category === name) return cat;
      const found = cat.children && find(cat.children, name);
      if (found) return found;
    }
    return null;
  };

  const insertForecasts = (values) =>
    dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES ${values}`,
    );

  const insertTransactions = (values) =>
    dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       SELECT v.column1, v.column2, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(v.column3)) ORDER BY id LIMIT 1),
         v.column4, v.column5, v.column6, v.column7
       FROM (VALUES ${values}) v`,
    );

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-view-budget"),
    );
    service = createTestServices(dbManager).reconciliationService;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Groceries', 4),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("exposes an active budget's id, amount and frequency", async () => {
    await insertForecasts(`(7, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);
    await insertTransactions(`(1, '${MONTH}-05', 'Checking', 'Supermarket', -80, 'Groceries', 0)`);

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(groceries.budget).to.deep.equal({
      forecast_id: 7,
      amount: -600,
      frequency: "monthly",
      delayed_to: undefined,
      cancelled: false,
    });
    expect(isActiveBudget(groceries.budget)).to.equal(true);
  });

  it("leaves budget unset for a category with only transaction forecasts", async () => {
    await insertForecasts(`(1, 'Groceries', -100, 'once', '${MONTH}', 'transaction')`);

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(groceries.budget).to.equal(undefined);
  });

  it("reports a budget on its own category only, not on its parent", async () => {
    await insertForecasts(`(7, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);

    const result = await service.getCategoryReconciliation(MONTH);

    expect(find(result, "Groceries").budget.forecast_id).to.equal(7);
    expect(find(result, "Food").budget).to.equal(undefined);
  });

  it("marks a delayed budget with the month it moved to, not active", async () => {
    await insertForecasts(`(7, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (7, '${MONTH}', '2025-03')`,
    );

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(groceries.budget.delayed_to).to.equal("2025-03");
    expect(groceries.budget.cancelled).to.equal(false);
    expect(isActiveBudget(groceries.budget)).to.equal(false);
  });

  it("marks a cancelled budget cancelled, not active", async () => {
    await insertForecasts(`(7, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (7, '${MONTH}')`,
    );

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(groceries.budget.cancelled).to.equal(true);
    expect(isActiveBudget(groceries.budget)).to.equal(false);
  });
});
