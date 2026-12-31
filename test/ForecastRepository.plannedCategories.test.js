const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const NOW = "2026-11";
const BOTH = ["cash", "credit"];

describe("ForecastRepository.getPlannedCategories (#1781)", () => {
  let dbManager;
  let repo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-planned-categories"));
    await dbManager.waitUntilReady();
    repo = createTestServices(dbManager).forecastRepo;
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios");
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Food', NULL), (2, 'Groceries', 1), (3, 'Dining', 1), (4, 'Takeout', 3),
      (5, 'Home', NULL), (6, 'Renovation', 5)
    `);
    await dbManager.runAsync(`
      INSERT INTO scenarios (id, name, is_active, start_month, end_month) VALUES
      (1, 'Active', true, '2026-01', NULL), (2, 'Inactive', false, '2026-01', NULL), (3, 'Over', true, '2025-01', '2025-12')
    `);
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, forecast_type, scenario_id, account_type, target_month, end_month) VALUES
      ('Rent', -900, 'monthly', 'transaction', NULL, 'cash', NULL, NULL),
      ('Daycare', -1200, 'monthly', 'transaction', 1, 'cash', NULL, NULL),
      ('Boat', -300, 'monthly', 'transaction', 2, 'cash', NULL, NULL),
      ('Camp', -300, 'monthly', 'transaction', 3, 'cash', NULL, NULL),
      ('Gym', -50, 'monthly', 'transaction', NULL, 'cash', NULL, '2026-10'),
      ('Car repairs', -800, 'once', 'transaction', NULL, 'cash', '2024-03', NULL),
      ('Tires', -600, 'once', 'transaction', NULL, 'cash', '2027-02', NULL),
      ('Card fee', -95, 'yearly', 'transaction', NULL, 'credit', NULL, NULL),
      ('Phone', -80, 'monthly', 'transaction', NULL, NULL, NULL, NULL)
    `);
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM forecasts WHERE category IN ('Dining', 'Home')");
  });

  after(async () => {
    await dbManager.close();
  });

  it("names categories with a live forecast, active scenarios included", async () => {
    const planned = await repo.getPlannedCategories(NOW, BOTH);
    expect(planned.sort()).to.deep.equal(["Card fee", "Daycare", "Phone", "Rent", "Tires"]);
  });

  it("leaves out a forecast cancelled for good by this month, not one skipped once", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, account_type) VALUES
      (901, 'Home', -50, 'monthly', 'cash'), (902, 'Dining', -80, 'monthly', 'cash')
    `);
    await dbManager.runAsync(`
      INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent) VALUES
      (901, '2026-09', TRUE), (902, '2026-11', FALSE)
    `);
    const planned = await repo.getPlannedCategories(NOW, BOTH);
    expect(planned).to.not.include("Home");
    expect(planned).to.include("Dining");
  });

  it("leaves out a forecast on an account type the view doesn't show", async () => {
    const planned = await repo.getPlannedCategories(NOW, ["cash"]);
    expect(planned).to.not.include("Card fee");
    expect(planned).to.include("Phone");
  });

  it("covers a category forecast's subcategories, and a transaction forecast's own category only", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, forecast_type, account_type) VALUES
      ('Dining', -400, 'monthly', 'category', 'cash'),
      ('Home', -2000, 'monthly', 'transaction', 'cash')
    `);
    const planned = await repo.getPlannedCategories(NOW, BOTH);
    expect(planned).to.include.members(["Dining", "Takeout", "Home"]);
    expect(planned).to.not.include.members(["Groceries", "Renovation"]);
  });
});
