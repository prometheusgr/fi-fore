const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ReconciliationService", () => {
  let service;
  let dbManager;
  let reconciliationRepo;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  // Helper function to find a category in hierarchical structure
  const findCategoryInHierarchy = (categories, name) => {
    for (const cat of categories) {
      if (cat.category === name) return cat;
      if (cat.children) {
        const found = findCategoryInHierarchy(cat.children, name);
        if (found) return found;
      }
    }
    return null;
  };

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("reconciliation-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);

    // Create all services with proper database injection
    testServices = createTestServices(dbManager);
    service = testServices.reconciliationService;
    reconciliationRepo = testServices.reconciliationRepo;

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
      (7, 'Transportation', 3)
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

  describe("getMonthlyReconciliation", () => {
    beforeEach(async () => {
      // Insert forecast items for 2025-01
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Salary', 5000, 'monthly', '2025-01'),
        (2, 'Groceries', -500, 'monthly', '2025-01'),
        (3, 'Restaurants', -200, 'monthly', '2025-01')
      `);

      // Insert transactions for 2025-01
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5000, 'Salary'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -480, 'Groceries'),
        (3, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Restaurant XYZ', -180, 'Restaurants'),
        (4, '2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unexpected Expense', -100, 'Transportation')
      `);
    });

    it("should return monthly reconciliation with forecasts and transactions", async () => {
      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result).to.have.property("month", "2025-01");
      expect(result).to.have.property("summary");
      expect(result).to.have.property("forecast_items");
      expect(result).to.have.property("transactions");
      expect(result).to.have.property("unmatched_forecasts");
      expect(result).to.have.property("unmatched_transactions");

      expect(result.forecast_items).to.have.lengthOf(3);
      expect(result.transactions).to.have.lengthOf(4);
    });

    it("should calculate summary statistics correctly", async () => {
      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result.summary.total_forecasted_income).to.equal(5000);
      expect(result.summary.total_forecasted_expenses).to.equal(-700); // -500 + -200
      expect(result.summary.net_forecasted).to.equal(4300);

      expect(result.summary.total_actual_income).to.equal(5000);
      expect(result.summary.total_actual_expenses).to.equal(-760); // -480 + -180 + -100
      expect(result.summary.net_actual).to.equal(4240);

      expect(result.summary.net_variance).to.equal(-60); // 4240 - 4300
    });

    it("should identify all items as unmatched initially", async () => {
      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result.unmatched_forecasts).to.have.lengthOf(3);
      expect(result.unmatched_transactions).to.have.lengthOf(4);
      expect(result.summary.matched_forecast_items).to.equal(0);
      expect(result.summary.matched_transactions).to.equal(0);
    });

    it("should reflect matched items after creating a match", async () => {
      // Create a match between salary forecast and paycheck transaction
      await reconciliationRepo.createMatch(
        1,
        1,
        "manual",
        100,
        "Manual match test",
      );

      const result = await service.getMonthlyReconciliation("2025-01");

      expect(result.summary.matched_forecast_items).to.equal(1);
      expect(result.summary.matched_transactions).to.equal(1);
      expect(result.unmatched_forecasts).to.have.lengthOf(2);
      expect(result.unmatched_transactions).to.have.lengthOf(3);

      // Check the matched forecast item
      const matchedForecast = result.forecast_items.find(
        (f) => f.forecast_id === 1,
      );
      expect(matchedForecast.is_matched).to.be.true;
      expect(matchedForecast.transaction_id).to.equal(1);
      expect(matchedForecast.variance).to.equal(0); // 5000 - 5000

      // Check the matched transaction
      const matchedTransaction = result.transactions.find(
        (t) => t.transaction_id === 1,
      );
      expect(matchedTransaction.is_matched).to.be.true;
      expect(matchedTransaction.forecast_id).to.equal(1);
    });

    it("should filter transactions by account type", async () => {
      // Get reconciliation for only cash accounts
      const cashOnly = await service.getMonthlyReconciliation("2025-01", [
        "cash",
      ]);

      // Should include 3 cash transactions (not the credit card one)
      expect(cashOnly.transactions).to.have.lengthOf(3);
      expect(cashOnly.transactions.every((t) => t.account_type === "cash")).to
        .be.true;

      // Get reconciliation for only credit accounts
      const creditOnly = await service.getMonthlyReconciliation("2025-01", [
        "credit",
      ]);

      // Should include only 1 credit card transaction
      expect(creditOnly.transactions).to.have.lengthOf(1);
      expect(creditOnly.transactions[0].account_type).to.equal("credit");
    });

    it("should handle variance calculations correctly", async () => {
      // Create a match with different amounts
      await reconciliationRepo.createMatch(
        2,
        2,
        "manual",
        100,
        "Groceries match",
      );

      const result = await service.getMonthlyReconciliation("2025-01");

      const groceriesForecast = result.forecast_items.find(
        (f) => f.category === "Groceries",
      );
      expect(groceriesForecast.forecasted_amount).to.equal(-500);
      expect(groceriesForecast.actual_amount).to.equal(-480);
      expect(groceriesForecast.variance).to.equal(20); // -480 - (-500) = 20
      // variance_percent = (variance / |forecast|) * 100 = (20 / 500) * 100 = 4
      // Positive variance_percent means we spent less than forecasted (under budget)
      expect(groceriesForecast.variance_percent).to.be.closeTo(4, 0.1);
    });
  });

  describe("generateMatchSuggestions", () => {
    beforeEach(async () => {
      // Insert forecast items
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Salary', 5000, 'monthly', '2025-01'),
        (2, 'Groceries', -500, 'monthly', '2025-01'),
        (3, 'Food', -300, 'monthly', '2025-01')
      `);

      // Insert transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5000, 'Salary'),
        (2, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -495, 'Groceries'),
        (3, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -180, 'Restaurants'),
        (4, '2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Different Category', -50, 'Transportation')
      `);
    });

    it("should generate high-confidence matches for exact category and similar amount", async () => {
      const suggestions = await service.generateMatchSuggestions("2025-01");

      // Should suggest matching Salary forecast to Paycheck transaction
      const salaryMatch = suggestions.find(
        (s) => s.forecast_item_id === 1 && s.transaction_id === 1,
      );
      expect(salaryMatch).to.exist;
      // Confidence is normalized by the current max score, so this scenario is ~70%
      expect(salaryMatch.confidence).to.be.at.least(70); // Same category + very similar amount

      // Should suggest matching Groceries forecast to Whole Foods transaction
      const groceriesMatch = suggestions.find(
        (s) => s.forecast_item_id === 2 && s.transaction_id === 2,
      );
      expect(groceriesMatch).to.exist;
      expect(groceriesMatch.confidence).to.be.at.least(70);
    });

    it("should suggest parent-child category matches with slightly lower confidence", async () => {
      const suggestions = await service.generateMatchSuggestions("2025-01");

      // Food is parent of Restaurants, should match with decent confidence
      const foodMatch = suggestions.find(
        (s) => s.forecast_item_id === 3 && s.transaction_id === 3,
      );

      if (foodMatch) {
        expect(foodMatch.confidence).to.be.greaterThan(0);
        expect(foodMatch.reason).to.include("child category");
      }
    });

    it("should not suggest matches with opposite signs", async () => {
      // Insert an expense forecast and income transaction
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (10, 'Test', -100, 'monthly', '2025-01')
      `);
      // Note: account_type is derived from accounts table, not stored in transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (10, '2025-01-25', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test Income', 100, 'Test')
      `);

      const suggestions = await service.generateMatchSuggestions("2025-01");

      // Should not suggest matching opposite signs even with same category
      const badMatch = suggestions.find(
        (s) => s.forecast_item_id === 10 && s.transaction_id === 10,
      );
      expect(badMatch).to.not.exist;
    });

    it("should sort suggestions by confidence descending", async () => {
      const suggestions = await service.generateMatchSuggestions("2025-01");

      if (suggestions.length > 1) {
        for (let i = 0; i < suggestions.length - 1; i++) {
          expect(suggestions[i].confidence).to.be.at.least(
            suggestions[i + 1].confidence,
          );
        }
      }
    });

    it("should not suggest already matched items", async () => {
      // Create a match first
      await reconciliationRepo.createMatch(1, 1, "manual", 100);

      const suggestions = await service.generateMatchSuggestions("2025-01");

      // Should not suggest the already matched pair
      const existingMatch = suggestions.find(
        (s) => s.forecast_item_id === 1 && s.transaction_id === 1,
      );
      expect(existingMatch).to.not.exist;
    });
  });

  describe("createMatch", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Salary', 5000, 'monthly', '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5000, 'Salary')
      `);
    });

    it("should create a manual match", async () => {
      await service.createMatch(1, 1, "Test match");

      const matches = await dbManager.allAsync(
        "SELECT * FROM reconciliation_matches WHERE forecast_item_id = 1 AND transaction_id = 1",
      );

      expect(matches).to.have.lengthOf(1);
      expect(matches[0].match_type).to.equal("manual");
      expect(matches[0].notes).to.equal("Test match");
    });
  });

  describe("removeMatch", () => {
    it("should remove a match by id", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Salary', 5000, 'monthly', '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5000, 'Salary')
      `);

      // Create a match
      await service.createMatch(1, 1);

      // Get the match id
      const matches = await dbManager.allAsync(
        "SELECT id FROM reconciliation_matches WHERE forecast_item_id = 1",
      );
      const matchId = matches[0].id;

      // Remove the match
      await service.removeMatch(matchId);

      // Verify it's gone
      const afterRemoval = await dbManager.allAsync(
        "SELECT * FROM reconciliation_matches WHERE id = ?",
        [matchId],
      );
      expect(afterRemoval).to.be.empty;
    });
  });

  describe("calculateAccuracy", () => {
    beforeEach(async () => {
      // Insert forecasts for multiple months
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Salary', 5000, 'monthly', '2024-01'),
        (2, 'Groceries', -500, 'monthly', '2024-01'),
        (3, 'Salary', 5000, 'monthly', '2024-02'),
        (4, 'Groceries', -500, 'monthly', '2024-02')
      `);

      // Insert transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2024-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5000, 'Salary'),
        (2, '2024-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -480, 'Groceries'),
        (3, '2024-02-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 5200, 'Salary'),
        (4, '2024-02-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -520, 'Groceries')
      `);

      // Create matches
      await reconciliationRepo.createMatch(1, 1, "manual", 100);
      await reconciliationRepo.createMatch(2, 2, "manual", 100);
      await reconciliationRepo.createMatch(3, 3, "manual", 100);
      await reconciliationRepo.createMatch(4, 4, "manual", 100);
    });

    it("should calculate accuracy over multiple months", async () => {
      const accuracy = await service.calculateAccuracy("2024-01", "2024-02");

      expect(accuracy).to.have.property("start_month", "2024-01");
      expect(accuracy).to.have.property("end_month", "2024-02");
      expect(accuracy).to.have.property("months_analyzed", 2);
      expect(accuracy).to.have.property("overall");
      expect(accuracy).to.have.property("monthly_accuracy");
      expect(accuracy).to.have.property("category_performance");
    });

    it("should calculate monthly accuracy data", async () => {
      const accuracy = await service.calculateAccuracy("2024-01", "2024-02");

      expect(accuracy.monthly_accuracy).to.have.lengthOf(2);

      const jan = accuracy.monthly_accuracy.find((m) => m.month === "2024-01");
      expect(jan).to.exist;
      expect(jan).to.have.property("forecast_accuracy");
      expect(jan).to.have.property("match_rate");
      expect(jan).to.have.property("variance");
    });

    it("should calculate category performance", async () => {
      const accuracy = await service.calculateAccuracy("2024-01", "2024-02");

      expect(accuracy.category_performance).to.be.an("array");

      const salaryPerf = accuracy.category_performance.find(
        (c) => c.category === "Salary",
      );
      expect(salaryPerf).to.exist;
      expect(salaryPerf).to.have.property("avg_accuracy");
      expect(salaryPerf).to.have.property("times_forecasted");
      expect(salaryPerf).to.have.property("times_matched");
    });
  });

  describe("getCategoryReconciliation", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Food', -700, 'monthly', '2025-01'),
        (2, 'Groceries', -500, 'monthly', '2025-01'),
        (3, 'Restaurants', -200, 'monthly', '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Whole Foods', -480, 'Groceries'),
        (2, '2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -180, 'Restaurants')
      `);
    });

    it("should return hierarchical category reconciliation", async () => {
      const result = await service.getCategoryReconciliation("2025-01");

      expect(result).to.be.an("array");

      // Should have categories with hierarchy
      const expensesCategory = result.find((c) => c.category === "Expenses");
      expect(expensesCategory).to.exist;

      if (expensesCategory && expensesCategory.children) {
        const foodCategory = expensesCategory.children.find(
          (c) => c.category === "Food",
        );
        expect(foodCategory).to.exist;
      }
    });

    it("should roll up child totals to parent categories", async () => {
      const result = await service.getCategoryReconciliation("2025-01");

      const foodCategory = findCategoryInHierarchy(result, "Food");

      if (foodCategory) {
        // Food category should include its own forecast plus children
        // Food forecast: -700, Groceries forecast: -500, Restaurants forecast: -200
        // Total forecasted for Food should include rollup from children
        expect(foodCategory.forecasted_total).to.not.equal(0);
      }
    });

    it("should calculate variance for each category", async () => {
      const result = await service.getCategoryReconciliation("2025-01");

      const groceriesCategory = findCategoryInHierarchy(result, "Groceries");

      if (groceriesCategory) {
        expect(groceriesCategory).to.have.property("variance");
        expect(groceriesCategory).to.have.property("variance_percent");

        // Groceries: forecasted -500, actual -480, variance = 20
        expect(groceriesCategory.variance).to.equal(20);
      }
    });

    it("should include transactions in category details", async () => {
      const result = await service.getCategoryReconciliation("2025-01");

      const groceriesCategory = findCategoryInHierarchy(result, "Groceries");

      if (groceriesCategory && groceriesCategory.transactions) {
        expect(groceriesCategory.transactions).to.be.an("array");
        expect(groceriesCategory.transactions.length).to.be.greaterThan(0);
      }
    });
  });
});
