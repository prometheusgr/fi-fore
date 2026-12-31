const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService", () => {
  let service;
  let dbManager;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("forecast-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.forecastService;

    // Wait for database to initialize
    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");

    // Set up test categories
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Salary', 1),
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Housing', 3),
      (6, 'Bonus', 1),
      (7, 'Insurance', 3)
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
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
  });

  describe("getMonthlyForecast", () => {
    beforeEach(async () => {
      // Insert monthly recurring forecasts
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Salary', 5000, 'monthly'),
        (2, 'Food', -600, 'monthly'),
        (3, 'Housing', -2000, 'monthly')
      `);

      // Insert one-time forecast for specific month
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (4, 'Bonus', 1000, 'once', '2025-01')
      `);

      // Insert quarterly forecast
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (5, 'Insurance', -300, 'quarterly', '2025-01')
      `);
    });

    it("should return monthly forecast with income and expenses", async () => {
      const result = await service.getMonthlyForecast("2025-01");

      expect(result).to.have.property("month", "2025-01");
      expect(result).to.have.property("income");
      expect(result).to.have.property("expenses");
      expect(result).to.have.property("netForecast");

      expect(result.income).to.have.property("total");
      expect(result.income).to.have.property("items");
      expect(result.expenses).to.have.property("total");
      expect(result.expenses).to.have.property("items");
    });

    it("should include monthly recurring items", async () => {
      const result = await service.getMonthlyForecast("2025-01");

      const salaryItem = result.income.items.find(
        (i) => i.category === "Salary"
      );
      expect(salaryItem).to.exist;
      expect(salaryItem.amount).to.equal(5000);

      const foodItem = result.expenses.items.find((i) => i.category === "Food");
      expect(foodItem).to.exist;
      expect(foodItem.amount).to.equal(-600);
    });

    it("should include one-time items for their target month", async () => {
      const jan = await service.getMonthlyForecast("2025-01");
      const bonusJan = jan.income.items.find((i) => i.category === "Bonus");
      expect(bonusJan).to.exist;
      expect(bonusJan.amount).to.equal(1000);

      const feb = await service.getMonthlyForecast("2025-02");
      const bonusFeb = feb.income.items.find((i) => i.category === "Bonus");
      expect(bonusFeb).to.not.exist; // Should not appear in other months
    });

    it("should include quarterly items in appropriate months", async () => {
      const jan = await service.getMonthlyForecast("2025-01");
      const insuranceJan = jan.expenses.items.find(
        (i) => i.category === "Insurance"
      );
      expect(insuranceJan).to.exist;

      // April is 3 months after January
      const apr = await service.getMonthlyForecast("2025-04");
      const insuranceApr = apr.expenses.items.find(
        (i) => i.category === "Insurance"
      );
      expect(insuranceApr).to.exist;

      // February is not a quarterly occurrence
      const feb = await service.getMonthlyForecast("2025-02");
      const insuranceFeb = feb.expenses.items.find(
        (i) => i.category === "Insurance"
      );
      expect(insuranceFeb).to.not.exist;
    });

    it("should calculate totals correctly", async () => {
      const result = await service.getMonthlyForecast("2025-01");

      // Income: Salary (5000) + Bonus (1000) = 6000
      expect(result.income.total).to.equal(6000);

      // Expenses: Food (-600) + Housing (-2000) + Insurance (-300) = -2900
      expect(result.expenses.total).to.equal(-2900);

      // Net: 6000 + (-2900) = 3100
      expect(result.netForecast).to.equal(3100);
    });

    it("should use current month when no month specified", async () => {
      const result = await service.getMonthlyForecast();

      expect(result.month).to.match(/^\d{4}-\d{2}$/); // Should be in YYYY-MM format
    });

    it("should include scenario items for active scenarios", async () => {
      // Create an active scenario
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month, end_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01', '2025-03')
      `);

      // Add forecast item to scenario
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, scenario_id) VALUES
        (10, 'Scenario Expense', -500, 'monthly', '2025-01', 1)
      `);

      const result = await service.getMonthlyForecast("2025-01");

      const scenarioItem = result.expenses.items.find(
        (i) => i.category === "Scenario Expense"
      );
      expect(scenarioItem).to.exist;
      expect(scenarioItem.amount).to.equal(-500);
      expect(scenarioItem.scenario_id).to.equal(1);
    });

    it("should not include scenario items outside scenario date range", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month, end_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-02', '2025-03')
      `);

      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, scenario_id) VALUES
        (10, 'Scenario Expense', -500, 'monthly', '2025-02', 1)
      `);

      // January is before scenario starts
      const jan = await service.getMonthlyForecast("2025-01");
      const scenarioItemJan = jan.expenses.items.find(
        (i) => i.category === "Scenario Expense"
      );
      expect(scenarioItemJan).to.not.exist;

      // February is within scenario range
      const feb = await service.getMonthlyForecast("2025-02");
      const scenarioItemFeb = feb.expenses.items.find(
        (i) => i.category === "Scenario Expense"
      );
      expect(scenarioItemFeb).to.exist;

      // April is after scenario ends
      const apr = await service.getMonthlyForecast("2025-04");
      const scenarioItemApr = apr.expenses.items.find(
        (i) => i.category === "Scenario Expense"
      );
      expect(scenarioItemApr).to.not.exist;
    });

    it("should filter forecasts by account type", async () => {
      // Clear existing forecasts and set up categories
      await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
      await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Salary', 1),
        (3, 'Investment Income', 1),
        (4, 'Expenses', NULL),
        (5, 'Food', 4),
        (6, 'Credit Payment', 4)
      `);

      // Create forecasts for different account types
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, account_type) VALUES
        (1, 'Salary', 5000, 'monthly', 'cash'),
        (2, 'Investment Income', 1000, 'monthly', 'investment'),
        (3, 'Food', -600, 'monthly', 'cash'),
        (4, 'Credit Payment', -500, 'monthly', 'credit')
      `);

      // Get forecasts for cash accounts only
      const cashResult = await service.getMonthlyForecast("2025-01", "cash");

      expect(cashResult.income.items).to.have.lengthOf(1);
      expect(cashResult.income.items[0].category).to.equal("Salary");
      expect(cashResult.expenses.items).to.have.lengthOf(1);
      expect(cashResult.expenses.items[0].category).to.equal("Food");

      // Get forecasts for investment accounts only
      const invResult = await service.getMonthlyForecast("2025-01", "investment");

      expect(invResult.income.items).to.have.lengthOf(1);
      expect(invResult.income.items[0].category).to.equal("Investment Income");
      expect(invResult.expenses.items).to.have.lengthOf(0);

      // Get forecasts for credit accounts only
      const creditResult = await service.getMonthlyForecast("2025-01", "credit");

      expect(creditResult.income.items).to.have.lengthOf(0);
      expect(creditResult.expenses.items).to.have.lengthOf(1);
      expect(creditResult.expenses.items[0].category).to.equal("Credit Payment");
    });
  });

  describe("getAllForecastItems", () => {
    it("should return all forecast items", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency) VALUES
        ('Salary', 5000, 'monthly'),
        ('Food', -600, 'monthly'),
        ('Bonus', 1000, 'once')
      `);

      const items = await service.getAllForecastItems();

      expect(items).to.have.lengthOf(3);
    });
  });

  describe("getForecastItem", () => {
    it("should return a specific forecast item by id", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Salary', 5000, 'monthly')
      `);

      const item = await service.getForecastItem(1);

      expect(item).to.exist;
      expect(item.category).to.equal("Salary");
      expect(item.amount).to.equal(5000);
    });

    it("should return null for non-existent id", async () => {
      const item = await service.getForecastItem(99999);

      expect(item).to.be.null;
    });
  });

  describe("createForecastItem", () => {
    it("should create a monthly forecast item", async () => {
      const item = await service.createForecastItem(
        { category: "Salary", amount: 5000, frequency: "monthly", notes: "Regular monthly salary" }
      );

      expect(item).to.exist;
      expect(item.category).to.equal("Salary");
      expect(item.amount).to.equal(5000);
      expect(item.frequency).to.equal("monthly");
      expect(item.notes).to.equal("Regular monthly salary");
    });

    it("should create a one-time forecast item with target month", async () => {
      const item = await service.createForecastItem(
        { category: "Bonus", amount: 1000, frequency: "once", notes: "Annual bonus", target_month: "2025-12" }
      );

      expect(item).to.exist;
      expect(item.frequency).to.equal("once");
      expect(item.target_month).to.equal("2025-12");
    });

    it("should reject invalid frequency", async () => {
      try {
        await service.createForecastItem({ category: "Test", amount: 100, frequency: "invalid", notes: "Test" });
        expect.fail("Should have thrown error");
      } catch (error) {
        expect(error.message).to.include("Invalid frequency");
      }
    });

    it("should require target_month for one-time items", async () => {
      try {
        await service.createForecastItem(
          { category: "Bonus", amount: 1000, frequency: "once", notes: "Missing target month" }
        );
        expect.fail("Should have thrown error");
      } catch (error) {
        expect(error.message).to.include("target_month is required");
      }
    });

    it("should create forecast with specific account type", async () => {
      const item = await service.createForecastItem(
        { category: "Investment Income", amount: 1000, frequency: "monthly", notes: "Dividend income", account_type: "investment" }
      );

      expect(item).to.exist;
      expect(item.account_type).to.equal("investment");
    });

    it("should default to cash account type if not specified", async () => {
      const item = await service.createForecastItem(
        { category: "Salary", amount: 5000, frequency: "monthly", notes: "Regular salary" }
      );

      expect(item).to.exist;
      expect(item.account_type).to.equal("cash");
    });

    it("should reject invalid account type", async () => {
      try {
        await service.createForecastItem(
          { category: "Test", amount: 100, frequency: "monthly", notes: "Test", account_type: "invalid" }
        );
        expect.fail("Should have thrown error");
      } catch (error) {
        expect(error.message).to.include("Invalid account_type");
      }
    });

    it("should create forecast item linked to scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01')
      `);

      const item = await service.createForecastItem(
        { category: "Scenario Expense", amount: -500, frequency: "monthly", notes: "Test", scenario_id: 1 }
      );

      expect(item.scenario_id).to.equal(1);
    });
  });

  describe("updateForecastItem", () => {
    it("should update an existing forecast item", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Salary', 5000, 'monthly')
      `);

      const updated = await service.updateForecastItem(
        1, { category: "Salary", amount: 5500, frequency: "monthly", notes: "Updated salary" }
      );

      expect(updated).to.exist;
      expect(updated.amount).to.equal(5500);
      expect(updated.notes).to.equal("Updated salary");
    });

    it("should return null for non-existent item", async () => {
      const updated = await service.updateForecastItem(
        99999, { category: "Test", amount: 100, frequency: "monthly" }
      );

      expect(updated).to.be.null;
    });

    it("should validate frequency on update", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Salary', 5000, 'monthly')
      `);

      try {
        await service.updateForecastItem(1, { category: "Salary", amount: 5000, frequency: "invalid" });
        expect.fail("Should have thrown error");
      } catch (error) {
        expect(error.message).to.include("Invalid frequency");
      }
    });
  });

  describe("deleteForecastItem", () => {
    it("should delete a forecast item", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Test', 100, 'monthly')
      `);

      const result = await service.deleteForecastItem(1);

      expect(result).to.be.true;

      const deleted = await dbManager.allAsync(
        "SELECT * FROM forecasts WHERE id = 1"
      );
      expect(deleted).to.be.empty;
    });
  });

  describe("linkForecastToScenario", () => {
    it("should link a forecast item to a scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Test', 100, 'monthly')
      `);

      const updated = await service.linkForecastToScenario(1, 1);

      expect(updated).to.exist;
      expect(updated.scenario_id).to.equal(1);
    });

    it("should reject linking to non-existent scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency) VALUES
        (1, 'Test', 100, 'monthly')
      `);

      try {
        await service.linkForecastToScenario(1, 99999);
        expect.fail("Should have thrown error");
      } catch (error) {
        expect(error.message).to.include("does not exist");
      }
    });
  });

  describe("unlinkForecastFromScenario", () => {
    it("should unlink a forecast item from scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, scenario_id) VALUES
        (1, 'Test', 100, 'monthly', 1)
      `);

      const updated = await service.unlinkForecastFromScenario(1);

      expect(updated).to.exist;
      expect(updated.scenario_id).to.be.null;
    });
  });

  describe("getForecastsByScenario", () => {
    it("should return all forecasts linked to a scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, scenario_id) VALUES
        ('Item 1', 100, 'monthly', 1),
        ('Item 2', -50, 'monthly', 1),
        ('Item 3', 200, 'monthly', NULL)
      `);

      const items = await service.getForecastsByScenario(1);

      expect(items).to.have.lengthOf(2);
      expect(items.every((i) => i.scenario_id === 1)).to.be.true;
    });
  });

  describe("getUnlinkedForecasts", () => {
    it("should return forecasts not linked to any scenario", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, scenario_id) VALUES
        ('Linked', 100, 'monthly', 1),
        ('Unlinked 1', -50, 'monthly', NULL),
        ('Unlinked 2', 200, 'monthly', NULL)
      `);

      const items = await service.getUnlinkedForecasts();

      expect(items).to.have.lengthOf(2);
      expect(items.every((i) => i.scenario_id === null)).to.be.true;
    });
  });

  describe("getSummary", () => {
    beforeEach(async () => {
      await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Salary', 1),
        (3, 'Bonus', 1),
        (4, 'Expenses', NULL),
        (5, 'Food', 4),
        (6, 'Housing', 4)
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency) VALUES
        ('Salary', 5000, 'monthly'),
        ('Bonus', 1000, 'monthly'),
        ('Food', -600, 'monthly'),
        ('Housing', -2000, 'monthly')
      `);
    });

    it("should return summary with totals", async () => {
      const summary = await service.getSummary();

      expect(summary).to.have.property("totalIncome");
      expect(summary).to.have.property("totalExpenses");
      expect(summary).to.have.property("netForecast");
      expect(summary).to.have.property("itemCount");

      expect(summary.totalIncome).to.equal(6000); // 5000 + 1000
      expect(summary.totalExpenses).to.equal(-2600); // -600 + -2000
      expect(summary.netForecast).to.equal(3400);
      expect(summary.itemCount).to.equal(4);
    });
  });

  describe("getForecastProjection", () => {
    beforeEach(async () => {
      await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Salary', 1),
        (3, 'Expenses', NULL),
        (4, 'Food', 3)
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency) VALUES
        ('Salary', 5000, 'monthly'),
        ('Food', -600, 'monthly')
      `);
    });

    it("should return projection for specified months", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      expect(projection).to.have.property("months");
      expect(projection).to.have.property("categoryForecasts");
      expect(projection).to.have.property("accountProjections");
      expect(projection).to.have.property("monthlyNetForecast");

      expect(projection.months).to.have.lengthOf(3);
      expect(projection.months[0]).to.equal("2025-01");
    });

    it("should project category forecasts by month", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      const salaryForecast = projection.categoryForecasts.find(
        (c) => c.category === "Salary"
      );
      expect(salaryForecast).to.exist;
      expect(salaryForecast.monthlyAmounts).to.have.property("2025-01", 5000);
      expect(salaryForecast.monthlyAmounts).to.have.property("2025-02", 5000);
      expect(salaryForecast.monthlyAmounts).to.have.property("2025-03", 5000);
    });

    it("should carry each account's current balance without per-account plan balances", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      expect(projection.accountProjections).to.be.an("array");
      for (const account of projection.accountProjections) {
        expect(account).to.have.property("currentBalance");
        expect(account).to.not.have.property("monthlyBalances");
      }
    });

    it("should calculate monthly net forecast", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      expect(projection.monthlyNetForecast).to.have.property("2025-01", 4400); // 5000 - 600
      expect(projection.monthlyNetForecast).to.have.property("2025-02", 4400);
      expect(projection.monthlyNetForecast).to.have.property("2025-03", 4400);
    });

    it("should handle one-time items in projection", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, target_month) VALUES
        ('Bonus', 1000, 'once', '2025-02')
      `);

      const projection = await service.getForecastProjection(3, "2025-01");

      // Bonus should only appear in February
      expect(projection.monthlyNetForecast["2025-01"]).to.equal(4400); // No bonus
      expect(projection.monthlyNetForecast["2025-02"]).to.equal(5400); // With bonus
      expect(projection.monthlyNetForecast["2025-03"]).to.equal(4400); // No bonus
    });

    it("should include scenario impacts when requested", async () => {
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month, end_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01', '2025-02')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, target_month, scenario_id) VALUES
        ('Scenario Item', -200, 'monthly', '2025-01', 1)
      `);

      const withScenarios = await service.getForecastProjection(
        3,
        "2025-01",
        true
      );
      const withoutScenarios = await service.getForecastProjection(
        3,
        "2025-01",
        false
      );

      // With scenarios should include the scenario item
      expect(withScenarios.monthlyNetForecast["2025-01"]).to.equal(4200); // 4400 - 200

      // Without scenarios should not include it
      expect(withoutScenarios.monthlyNetForecast["2025-01"]).to.equal(4400);
    });

    it("should net untyped forecasts into the cash plan each month", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      expect(projection.monthlyNetForecastByType.cash).to.deep.equal({
        "2025-01": 4400,
        "2025-02": 4400,
        "2025-03": 4400,
      });
      expect(projection.monthlyNetForecastByType.credit ?? {}).to.deep.equal({});
    });

    it("should apply forecasts only to matching account types", async () => {
      await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, account_type) VALUES
        (1, 'Salary', 5000, 'monthly', 'cash'),
        (2, 'Investment Income', 1000, 'monthly', 'investment'),
        (3, 'Credit Card Payment', -500, 'monthly', 'credit')
      `);

      const projection = await service.getForecastProjection(3, "2025-01");
      const byType = projection.monthlyNetForecastByType;

      expect(byType.cash["2025-01"]).to.equal(5000);
      expect(byType.investment["2025-01"]).to.equal(1000);
      expect(byType.credit["2025-01"]).to.equal(-500);
    });

    it("should use current month as default start month", async () => {
      const projection = await service.getForecastProjection(3);

      expect(projection.months).to.be.an("array").with.lengthOf(3);
      expect(projection.months[0]).to.match(/^\d{4}-\d{2}$/);
    });

    it("should sort categories with income first, then expenses", async () => {
      const projection = await service.getForecastProjection(3, "2025-01");

      const categories = projection.categoryForecasts;

      if (categories.length >= 2) {
        const firstCategory = categories[0];
        const lastCategory = categories[categories.length - 1];

        // First category should be income (positive)
        const firstTotal = Object.values(firstCategory.monthlyAmounts).reduce(
          (sum, amt) => sum + amt,
          0
        );

        // Last category should be expense (negative)
        const lastTotal = Object.values(lastCategory.monthlyAmounts).reduce(
          (sum, amt) => sum + amt,
          0
        );

        expect(firstTotal).to.be.greaterThan(0);
        expect(lastTotal).to.be.lessThan(0);
      }
    });
  });
});
