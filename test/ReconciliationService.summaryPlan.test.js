/**
 * Month summary totals agree with the category Plan (#408): delayed and
 * cancelled forecasts stay out unless they were matched.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("ReconciliationService - summary totals skip delayed/cancelled forecasts", () => {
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

  const delay = (id) =>
    dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (${id}, '${MONTH}', '2025-02')`,
    );

  const cancel = (id) =>
    dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (${id}, '${MONTH}')`,
    );

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("summary-plan"),
    );
    service = createTestServices(dbManager).reconciliationService;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Salary', 1),
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("forecasted expenses match the category Plan in the #408 repro", async () => {
    await insertForecasts(`
      (1, 'Restaurants', -40, 'monthly', '${MONTH}', 'transaction'),
      (2, 'Restaurants', -60, 'monthly', '${MONTH}', 'transaction'),
      (3, 'Restaurants', -25, 'monthly', '${MONTH}', 'transaction')
    `);
    await delay(1);
    await cancel(2);

    const { summary } = await service.getMonthlyReconciliation(MONTH);
    const plan = find(await service.getCategoryReconciliation(MONTH), "Restaurants")
      .forecasted_total;

    expect(plan).to.equal(-25);
    expect(summary.total_forecasted_expenses).to.equal(-25);
    expect(summary.net_forecasted).to.equal(-25);
    expect(summary.expenses_variance).to.equal(25);
  });

  it("leaves delayed and cancelled income out of forecasted income", async () => {
    await insertForecasts(`
      (1, 'Salary', 1000, 'monthly', '${MONTH}', 'transaction'),
      (2, 'Salary', 500, 'monthly', '${MONTH}', 'transaction'),
      (3, 'Salary', 200, 'monthly', '${MONTH}', 'transaction')
    `);
    await delay(1);
    await cancel(2);

    const { summary } = await service.getMonthlyReconciliation(MONTH);

    expect(summary.total_forecasted_income).to.equal(200);
    expect(summary.income_variance).to.equal(-200);
  });

  it("keeps a matched forecast in the summary even if later cancelled", async () => {
    await insertForecasts(`(1, 'Restaurants', -50, 'monthly', '${MONTH}', 'transaction')`);
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed) VALUES (1, '${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bistro', -50, 'Restaurants', 0)`,
    );
    await service.createMatch(1, 1);
    await cancel(1);

    const { summary } = await service.getMonthlyReconciliation(MONTH);

    expect(summary.total_forecasted_expenses).to.equal(-50);
  });

  it("accuracy measures against the same net plan", async () => {
    await insertForecasts(`
      (1, 'Restaurants', -40, 'monthly', '${MONTH}', 'transaction'),
      (3, 'Restaurants', -25, 'monthly', '${MONTH}', 'transaction')
    `);
    await cancel(1);
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed) VALUES (1, '${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bistro', -25, 'Restaurants', 0)`,
    );

    const accuracy = await service.calculateAccuracy(MONTH, MONTH);

    expect(accuracy.monthly_accuracy[0].forecast_accuracy).to.equal(100);
    expect(accuracy.category_performance[0].times_forecasted).to.equal(1);
  });
});
