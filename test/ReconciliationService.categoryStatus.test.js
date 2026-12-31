/**
 * Category view data (#387): per-category spent, plan, charges, open count,
 * and item status, per docs/CATEGORY_VIEW_SPEC.md.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("ReconciliationService.getCategoryReconciliation - category view data", () => {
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

  const statusOf = (items, idField, id) =>
    items.find((item) => item[idField] === id).status;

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
      getTestDatabasePath("category-view-data"),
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
      (5, 'Groceries', 4),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("spent includes matched and reviewed transactions", async () => {
    await insertForecasts(`(1, 'Groceries', -100, 'once', '${MONTH}', 'transaction')`);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Matched', -90, 'Groceries', 0),
      (2, '${MONTH}-06', 'Checking', 'Reviewed', -20, 'Groceries', 1),
      (3, '${MONTH}-07', 'Checking', 'Open', -5, 'Groceries', 0)
    `);
    await service.createMatch(1, 1);

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(groceries.actual_total).to.equal(-115);
    expect(groceries.forecasted_total).to.equal(-100);
    expect(groceries.transaction_count).to.equal(3);
  });

  it("gives transactions status open, matched or reviewed", async () => {
    await insertForecasts(`(1, 'Groceries', -100, 'once', '${MONTH}', 'transaction')`);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Matched', -90, 'Groceries', 0),
      (2, '${MONTH}-06', 'Checking', 'Reviewed', -20, 'Groceries', 1),
      (3, '${MONTH}-07', 'Checking', 'Open', -5, 'Groceries', 0)
    `);
    await service.createMatch(1, 1);

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(statusOf(groceries.transactions, "transaction_id", 1)).to.equal("matched");
    expect(statusOf(groceries.transactions, "transaction_id", 2)).to.equal("reviewed");
    expect(statusOf(groceries.transactions, "transaction_id", 3)).to.equal("open");
    expect(statusOf(groceries.forecasts, "forecast_id", 1)).to.equal("matched");
    expect(groceries.open_count).to.equal(1);
  });

  it("counts missed, unreviewed forecasts as open and reviewed ones as reviewed", async () => {
    await insertForecasts(`
      (1, 'Restaurants', -40, 'once', '${MONTH}', 'transaction'),
      (2, 'Restaurants', -60, 'once', '${MONTH}', 'transaction')
    `);
    await dbManager.runAsync(
      `INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (2, '${MONTH}', '${MONTH}')`,
    );

    const restaurants = find(await service.getCategoryReconciliation(MONTH), "Restaurants");

    expect(statusOf(restaurants.forecasts, "forecast_id", 1)).to.equal("open");
    expect(statusOf(restaurants.forecasts, "forecast_id", 2)).to.equal("reviewed");
    expect(restaurants.open_count).to.equal(1);
  });

  it("does not count delayed or cancelled forecasts as open", async () => {
    await insertForecasts(`
      (1, 'Restaurants', -40, 'monthly', '${MONTH}', 'transaction'),
      (2, 'Restaurants', -60, 'monthly', '${MONTH}', 'transaction')
    `);
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (1, '${MONTH}', '2025-02')`,
    );
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (2, '${MONTH}')`,
    );

    const restaurants = find(await service.getCategoryReconciliation(MONTH), "Restaurants");

    expect(statusOf(restaurants.forecasts, "forecast_id", 1)).to.equal("reviewed");
    expect(statusOf(restaurants.forecasts, "forecast_id", 2)).to.equal("reviewed");
    expect(restaurants.open_count).to.equal(0);
  });

  it("leaves delayed and cancelled forecasts out of plan, tagged with what happened", async () => {
    await insertForecasts(`
      (1, 'Restaurants', -40, 'monthly', '${MONTH}', 'transaction'),
      (2, 'Restaurants', -60, 'monthly', '${MONTH}', 'transaction'),
      (3, 'Restaurants', -25, 'monthly', '${MONTH}', 'transaction')
    `);
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (1, '${MONTH}', '2025-02')`,
    );
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (2, '${MONTH}')`,
    );

    const result = await service.getCategoryReconciliation(MONTH);
    const restaurants = find(result, "Restaurants");
    const forecast = (id) => restaurants.forecasts.find((f) => f.forecast_id === id);

    expect(restaurants.forecasted_total).to.equal(-25);
    expect(find(result, "Food").forecasted_total).to.equal(-25);
    expect(forecast(1).delayed_to).to.equal("2025-02");
    expect(forecast(2).cancelled).to.equal(true);
  });

  it("keeps a matched forecast in plan even if later cancelled", async () => {
    await insertForecasts(`(1, 'Restaurants', -50, 'monthly', '${MONTH}', 'transaction')`);
    await insertTransactions(`(1, '${MONTH}-05', 'Checking', 'Bistro', -50, 'Restaurants', 0)`);
    await service.createMatch(1, 1);
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (1, '${MONTH}')`,
    );

    const restaurants = find(await service.getCategoryReconciliation(MONTH), "Restaurants");

    expect(statusOf(restaurants.forecasts, "forecast_id", 1)).to.equal("matched");
    expect(restaurants.forecasted_total).to.equal(-50);
  });

  for (const outcome of ["cancelled", "delayed"]) {
    it(`a ${outcome} category budget neither plans nor covers its transactions`, async () => {
      await insertForecasts(`(1, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);
      await dbManager.runAsync(
        outcome === "cancelled"
          ? `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (1, '${MONTH}')`
          : `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (1, '${MONTH}', '2025-02')`,
      );
      await insertTransactions(`(1, '${MONTH}-05', 'Checking', 'Supermarket', -80, 'Groceries', 0)`);

      const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

      expect(groceries.forecasted_total).to.equal(0);
      expect(statusOf(groceries.transactions, "transaction_id", 1)).to.equal("open");
      expect(statusOf(groceries.forecasts, "forecast_id", 1)).to.equal("reviewed");
      expect(groceries.open_count).to.equal(1);
    });
  }

  it("marks transactions under a category-forecast budget covered, not open", async () => {
    await insertForecasts(`(1, 'Food', -600, 'monthly', '${MONTH}', 'category')`);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Supermarket', -80, 'Groceries', 0),
      (2, '${MONTH}-06', 'Checking', 'Bistro', -30, 'Restaurants', 0)
    `);

    const result = await service.getCategoryReconciliation(MONTH);
    const groceries = find(result, "Groceries");
    const food = find(result, "Food");

    expect(statusOf(groceries.transactions, "transaction_id", 1)).to.equal("covered");
    expect(statusOf(find(result, "Restaurants").transactions, "transaction_id", 2)).to.equal("covered");
    expect(food.forecasted_total).to.equal(-600);
    expect(food.open_count).to.equal(0);
  });

  it("excludes income forecasts like income transactions", async () => {
    await insertForecasts(`
      (1, 'Salary', 3000, 'monthly', '${MONTH}', 'transaction'),
      (2, 'Groceries', -100, 'once', '${MONTH}', 'transaction')
    `);
    await insertTransactions(`(1, '${MONTH}-01', 'Checking', 'Payroll', 3000, 'Salary', 0)`);

    const result = await service.getCategoryReconciliation(MONTH);

    expect(find(result, "Income")).to.equal(null);
    expect(find(result, "Salary")).to.equal(null);
    expect(find(result, "Groceries")).to.not.equal(null);
  });

  it("keeps a category whose open items net to zero", async () => {
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Bistro', -50, 'Restaurants', 0),
      (2, '${MONTH}-06', 'Checking', 'Bistro refund', 50, 'Restaurants', 0)
    `);

    const result = await service.getCategoryReconciliation(MONTH);

    expect(find(result, "Restaurants").open_count).to.equal(2);
    expect(find(result, "Food").open_count).to.equal(2);
  });

  it("rolls spent, plan, charges and open count up from children", async () => {
    await insertForecasts(`
      (1, 'Groceries', -100, 'once', '${MONTH}', 'transaction'),
      (2, 'Restaurants', -50, 'once', '${MONTH}', 'transaction')
    `);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Supermarket', -80, 'Groceries', 0),
      (2, '${MONTH}-06', 'Checking', 'Bistro', -30, 'Restaurants', 0),
      (3, '${MONTH}-07', 'Checking', 'Cafe', -10, 'Restaurants', 1)
    `);

    const result = await service.getCategoryReconciliation(MONTH);
    const food = find(result, "Food");
    const expenses = find(result, "Expenses");

    // Open: 2 unmatched transactions + 2 missed forecasts; the reviewed cafe is not open.
    for (const cat of [food, expenses]) {
      expect(cat.actual_total).to.equal(-120);
      expect(cat.forecasted_total).to.equal(-150);
      expect(cat.transaction_count).to.equal(3);
      expect(cat.open_count).to.equal(4);
      expect(cat.open_charge_count).to.equal(2);
    }
  });

  it("counts a Skip Needs Review account's charge as reviewed, not open (#2686)", async () => {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type, auto_reconcile) VALUES ('401k', 'cash', 1)");
    await insertTransactions(`(1, '${MONTH}-05', '401k', 'Deferral', -80, 'Groceries', 0)`);

    const groceries = find(await service.getCategoryReconciliation(MONTH), "Groceries");

    expect(statusOf(groceries.transactions, "transaction_id", 1)).to.equal("reviewed");
    expect(groceries.open_charge_count).to.equal(0);
  });

  it("derives the Other Categories group variance and percent from its totals (#393)", async () => {
    await insertForecasts(`
      (1, 'Gifts', -100, 'once', '${MONTH}', 'transaction'),
      (2, 'Pets', -100, 'once', '${MONTH}', 'transaction')
    `);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Checking', 'Present', -150, 'Gifts', 0),
      (2, '${MONTH}-06', 'Checking', 'Vet', -30, 'Pets', 0)
    `);

    const other = find(await service.getCategoryReconciliation(MONTH), "Other Categories");

    expect(other.variance).to.equal(other.actual_total - other.forecasted_total);
    expect(other.variance_percent).to.equal(
      (other.variance / Math.abs(other.forecasted_total)) * 100,
    );
    expect(other.variance_percent).to.not.equal(0);
  });
});
