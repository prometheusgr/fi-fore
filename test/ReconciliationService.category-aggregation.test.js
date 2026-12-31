/**
 * Unit tests for ReconciliationService category forecast aggregations
 * Tests the aggregation of transactions under category forecasts
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ReconciliationService - Category Forecast Aggregations", () => {
  let service;
  let dbManager;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("category-agg");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.reconciliationService;

    // Wait for database to initialize
    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");

    // Set up test categories
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Salary', 1),
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Groceries', 4),
      (6, 'Restaurants', 4),
      (7, 'Transportation', 3),
      (8, 'Entertainment', 3),
      (9, 'Miscellaneous', 3)
    `);

    // Set up test accounts
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'investment'),
      (3, 'Credit Card', 'credit')
    `);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up test data after each test
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
  });

  describe("category forecast aggregations", () => {
    it("should aggregate all transactions under a category forecast", async () => {
      // Create a category forecast
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Groceries', -500, 'monthly', '2025-01', 'category')
      `);

      // Create multiple transactions in the same category
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -150, 'Groceries'),
        (2, '2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Trader Joes', -180, 'Groceries'),
        (3, '2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Safeway', -200, 'Groceries')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result).to.have.property("category_forecast_aggregations");
      expect(result.category_forecast_aggregations).to.be.an("array");
      expect(result.category_forecast_aggregations).to.have.lengthOf(1);

      const agg = result.category_forecast_aggregations[0];
      expect(agg.forecast.category).to.equal("Groceries");
      expect(agg.forecastAmount).to.equal(-500);
      expect(agg.transactions).to.have.lengthOf(3);
      expect(agg.actualTotal).to.equal(-530); // -150 + -180 + -200
      expect(agg.variance).to.equal(-30); // -530 - (-500)
      expect(agg.transactionCount).to.equal(3);
    });

    it("should calculate variance percentage correctly", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Entertainment', -200, 'monthly', '2025-01', 'category')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Movie tickets', -50, 'Entertainment'),
        (2, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Concert', -100, 'Entertainment')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.actualTotal).to.equal(-150);
      expect(agg.variance).to.equal(50); // -150 - (-200)
      expect(agg.variancePercent).to.be.closeTo(25, 0.1); // (50 / 200) * 100
    });

    it("should handle category forecast with no transactions", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Transportation', -300, 'monthly', '2025-01', 'category')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecast.category).to.equal("Transportation");
      expect(agg.transactions).to.have.lengthOf(0);
      expect(agg.actualTotal).to.equal(0);
      expect(agg.variance).to.equal(300); // 0 - (-300)
      expect(agg.transactionCount).to.equal(0);
    });

    it("should handle multiple category forecasts", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Groceries', -400, 'monthly', '2025-01', 'category'),
        (2, 'Restaurants', -200, 'monthly', '2025-01', 'category')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -350, 'Groceries'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant A', -100, 'Restaurants'),
        (3, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant B', -80, 'Restaurants')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result.category_forecast_aggregations).to.have.lengthOf(2);

      const groceries = result.category_forecast_aggregations.find(
        (a) => a.forecast.category === "Groceries"
      );
      const restaurants = result.category_forecast_aggregations.find(
        (a) => a.forecast.category === "Restaurants"
      );

      expect(groceries.actualTotal).to.equal(-350);
      expect(groceries.transactionCount).to.equal(1);

      expect(restaurants.actualTotal).to.equal(-180);
      expect(restaurants.transactionCount).to.equal(2);
    });

    it("should not include transaction forecasts in aggregations", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Groceries', -400, 'monthly', '2025-01', 'category'),
        (2, 'Groceries', -150, 'monthly', '2025-01', 'transaction')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -350, 'Groceries')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      // Should only have one aggregation for the category forecast
      expect(result.category_forecast_aggregations).to.have.lengthOf(1);
      expect(
        result.category_forecast_aggregations[0].forecast.forecast_type
      ).to.equal("category");
    });

    it("should aggregate both matched and unmatched transactions", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Entertainment', -300, 'monthly', '2025-01', 'category'),
        (2, 'Entertainment', -50, 'monthly', '2025-01', 'transaction')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Movie', -50, 'Entertainment'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Concert', -100, 'Entertainment'),
        (3, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Theater', -80, 'Entertainment')
      `);

      // Create a match between transaction forecast and one transaction
      await dbManager.runAsync(`
        INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES
        (2, 1, 'manual')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      // Should aggregate all transactions regardless of match status
      expect(agg.transactions).to.have.lengthOf(3);
      expect(agg.actualTotal).to.equal(-230); // -50 + -100 + -80
    });
  });

  describe("match rate calculation with category forecasts", () => {
    it("should exclude category forecasts from match rate calculation", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Groceries', -500, 'monthly', '2025-01', 'category'),
        (2, 'Groceries', -150, 'monthly', '2025-01', 'transaction'),
        (3, 'Groceries', -200, 'monthly', '2025-01', 'transaction')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Store A', -150, 'Groceries'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Store B', -200, 'Groceries')
      `);

      // Match both transaction forecasts
      await dbManager.runAsync(`
        INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES
        (2, 1, 'manual'),
        (3, 2, 'manual')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      // Match rate should be 100% (2 matched transaction forecasts / 2 total transaction forecasts)
      // Category forecast should not affect match rate
      expect(result.summary.match_rate).to.equal(100);
    });

    it("should calculate match rate correctly with unmatched transaction forecasts", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Entertainment', -300, 'monthly', '2025-01', 'category'),
        (2, 'Entertainment', -50, 'monthly', '2025-01', 'transaction'),
        (3, 'Entertainment', -100, 'monthly', '2025-01', 'transaction'),
        (4, 'Entertainment', -80, 'monthly', '2025-01', 'transaction')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Event A', -50, 'Entertainment')
      `);

      // Match only one transaction forecast
      await dbManager.runAsync(`
        INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES
        (2, 1, 'manual')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      // Match rate should be 33.33% (1 matched / 3 transaction forecasts)
      expect(result.summary.match_rate).to.be.closeTo(33.33, 0.1);
    });
  });

  describe("positive amount categories (income)", () => {
    it("should handle category forecasts with positive amounts", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Salary', 5000, 'monthly', '2025-01', 'category')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5200, 'Salary')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecastAmount).to.equal(5000);
      expect(agg.actualTotal).to.equal(5200);
      expect(agg.variance).to.equal(200); // Over budget is positive
      expect(agg.variancePercent).to.equal(4); // (200 / 5000) * 100
    });
  });

  describe("edge cases", () => {
    it("should handle small forecast amount with actual overspend", async () => {
      // Note: Zero-amount forecasts are excluded from income/expenses,
      // so we use a small negative amount to test variance calculation
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Miscellaneous', -10, 'monthly', '2025-01', 'category')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unexpected', -50, 'Miscellaneous')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecastAmount).to.equal(-10);
      expect(agg.actualTotal).to.equal(-50);
      expect(agg.variance).to.equal(-40); // -50 - (-10) = -40
    });

    it("should return empty array when no category forecasts exist", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Groceries', -500, 'monthly', '2025-01', 'transaction')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Store', -500, 'Groceries')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result.category_forecast_aggregations).to.be.an("array");
      expect(result.category_forecast_aggregations).to.have.lengthOf(0);
    });
  });

  describe("parent category aggregating child transactions", () => {
    it("should aggregate transactions from child categories", async () => {
      // Create a category forecast for parent "Food"
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Food', -500, 'monthly', '2025-01', 'category')
      `);

      // Create transactions in child categories (Groceries, Restaurants)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -200, 'Groceries'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant A', -150, 'Restaurants'),
        (3, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Safeway', -100, 'Groceries')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecast.category).to.equal("Food");
      expect(agg.transactions).to.have.lengthOf(3);
      expect(agg.actualTotal).to.equal(-450); // -200 + -150 + -100
      expect(agg.variance).to.equal(50); // -450 - (-500)
      expect(agg.transactionCount).to.equal(3);

      // Check subcategory breakdown
      expect(agg.subcategoryBreakdown).to.be.an("array");
      expect(agg.subcategoryBreakdown).to.have.lengthOf(2);

      const groceriesBreakdown = agg.subcategoryBreakdown.find(
        (s) => s.category === "Groceries"
      );
      const restaurantsBreakdown = agg.subcategoryBreakdown.find(
        (s) => s.category === "Restaurants"
      );

      expect(groceriesBreakdown).to.exist;
      expect(groceriesBreakdown.total).to.equal(-300);
      expect(groceriesBreakdown.transactions).to.have.lengthOf(2);

      expect(restaurantsBreakdown).to.exist;
      expect(restaurantsBreakdown.total).to.equal(-150);
      expect(restaurantsBreakdown.transactions).to.have.lengthOf(1);
    });

    it("should aggregate transactions in both parent and child categories", async () => {
      // Create a category forecast for parent "Expenses"
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Expenses', -1000, 'monthly', '2025-01', 'category')
      `);

      // Create transactions in parent and various child categories
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'General expense', -100, 'Expenses'),
        (2, '2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -200, 'Food'),
        (3, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Movie', -50, 'Entertainment'),
        (4, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas', -80, 'Transportation')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecast.category).to.equal("Expenses");
      expect(agg.transactions).to.have.lengthOf(4);
      expect(agg.actualTotal).to.equal(-430);

      // Check subcategory breakdown contains all categories
      expect(agg.subcategoryBreakdown).to.have.lengthOf(4);

      const expensesBreakdown = agg.subcategoryBreakdown.find(
        (s) => s.category === "Expenses"
      );
      expect(expensesBreakdown).to.exist;
      expect(expensesBreakdown.total).to.equal(-100);
    });

    it("should handle multi-level hierarchy (grandparent > parent > child)", async () => {
      // Set up additional hierarchy: Food > Groceries > Organic
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (10, 'Organic', 5)
      `);

      // Create forecast on top-level category
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Food', -600, 'monthly', '2025-01', 'category')
      `);

      // Create transactions at all 3 levels
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'General food', -100, 'Food'),
        (2, '2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Regular groceries', -150, 'Groceries'),
        (3, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Organic produce', -80, 'Organic'),
        (4, '2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant', -120, 'Restaurants')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecast.category).to.equal("Food");
      expect(agg.transactions).to.have.lengthOf(4);
      expect(agg.actualTotal).to.equal(-450);

      // Check all 4 categories appear in breakdown
      expect(agg.subcategoryBreakdown).to.have.lengthOf(4);

      const categories = agg.subcategoryBreakdown.map((s) => s.category);
      expect(categories).to.include("Food");
      expect(categories).to.include("Groceries");
      expect(categories).to.include("Organic");
      expect(categories).to.include("Restaurants");
    });

    it("should handle parent forecast with no transactions in any descendant", async () => {
      // Create forecast for Transportation (which has no transactions)
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Transportation', -300, 'monthly', '2025-01', 'category')
      `);

      // Create transaction in a different category
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -150, 'Groceries')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      expect(agg.forecast.category).to.equal("Transportation");
      expect(agg.transactions).to.have.lengthOf(0);
      expect(agg.actualTotal).to.equal(0);
      expect(agg.variance).to.equal(300);
      expect(agg.subcategoryBreakdown).to.be.an("array");
      expect(agg.subcategoryBreakdown).to.have.lengthOf(0);
    });

    it("should calculate subcategory totals correctly", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Food', -800, 'monthly', '2025-01', 'category')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Store A', -100, 'Groceries'),
        (2, '2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Store B', -150, 'Groceries'),
        (3, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant A', -200, 'Restaurants'),
        (4, '2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant B', -120, 'Restaurants'),
        (5, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant C', -80, 'Restaurants')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      const groceriesBreakdown = agg.subcategoryBreakdown.find(
        (s) => s.category === "Groceries"
      );
      const restaurantsBreakdown = agg.subcategoryBreakdown.find(
        (s) => s.category === "Restaurants"
      );

      // Verify each subcategory total matches its transactions
      expect(groceriesBreakdown.total).to.equal(-250); // -100 + -150
      expect(groceriesBreakdown.transactions).to.have.lengthOf(2);

      expect(restaurantsBreakdown.total).to.equal(-400); // -200 + -120 + -80
      expect(restaurantsBreakdown.transactions).to.have.lengthOf(3);

      // Verify sum of subcategories equals actualTotal
      const subcategorySum = agg.subcategoryBreakdown.reduce(
        (sum, s) => sum + s.total,
        0
      );
      expect(subcategorySum).to.equal(agg.actualTotal);
    });

    it("should include parent category itself in descendant list", async () => {
      // Create forecast for a leaf category (has no children)
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
        (1, 'Entertainment', -200, 'monthly', '2025-01', 'category')
      `);

      // Create transaction in the same category
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Movie', -150, 'Entertainment')
      `);

      const result = await service.getMonthlyReconciliation("2025-01");
      const agg = result.category_forecast_aggregations[0];

      // Should still aggregate the transaction
      expect(agg.transactions).to.have.lengthOf(1);
      expect(agg.actualTotal).to.equal(-150);

      // Subcategory breakdown should contain the category itself
      expect(agg.subcategoryBreakdown).to.have.lengthOf(1);
      expect(agg.subcategoryBreakdown[0].category).to.equal("Entertainment");
    });
  });
});
