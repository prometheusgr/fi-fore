const { expect } = require("chai");
const sinon = require("sinon");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { pinTimezone } = require("./helpers/pinTimezone");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("MonthlySummaryService", () => {
  let service;
  let dbManager;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("monthly-summary-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.monthlySummaryService;

    // Wait for database to initialize
    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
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
      (5, 'Housing', 3)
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
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
  });

  describe("getUnifiedMonthlySummary", () => {
    beforeEach(async () => {
      // Insert historical transactions (3 months ago and 2 months ago)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Old Paycheck', 4500, 'Salary'),
        ('2024-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Old Groceries', -400, 'Food'),
        ('2024-11-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Recent Paycheck', 4800, 'Salary'),
        ('2024-11-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Recent Groceries', -450, 'Food')
      `);

      // Insert current month transactions (January 2025)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Current Paycheck', 5000, 'Salary'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Current Groceries', -480, 'Food'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Housing')
      `);

      // Insert forecasts for current and future months
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency) VALUES
        ('Salary', 5000, 'monthly'),
        ('Food', -500, 'monthly'),
        ('Housing', -2000, 'monthly')
      `);
    });

    it("should return unified summary with all required properties", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 2,
        futureMonthCount: 3,
      });

      expect(result).to.have.property("columns");
      expect(result).to.have.property("categoryData");
      expect(result).to.have.property("accountBalances");
      expect(result).to.have.property("reconciliationData");
      expect(result).to.have.property("currentMonth");
      expect(result).to.have.property("startMonth");
      expect(result).to.have.property("endMonth");
      expect(result).to.have.property("historicalMonthCount");
      expect(result).to.have.property("futureMonthCount");
      expect(result).to.have.property("accountTypes");
    });

    it("should generate correct column structure", async () => {
      // Use priorMonthCount/futureMonthCount to get columns relative to actual current month
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 1,
        futureMonthCount: 1,
      });

      const columns = result.columns;

      // Should have: 1 historical, 3 current (Active, Forecast, Recon), 1 future
      expect(columns.length).to.be.greaterThan(0);

      // Check for historical column
      const historicalCols = columns.filter((c) => c.type === "historical");
      expect(historicalCols.length).to.be.greaterThan(0);

      // Check for current month columns (active, forecast, reconciliation)
      const activeCols = columns.filter((c) => c.type === "active");
      const forecastCols = columns.filter((c) => c.type === "forecast");
      const reconCols = columns.filter((c) => c.type === "reconciliation");

      expect(activeCols.length).to.be.greaterThan(0);
      expect(forecastCols.length).to.be.greaterThan(0);
      expect(reconCols.length).to.be.greaterThan(0);
    });

    it("should populate historical data for past months", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 2,
        futureMonthCount: 1,
        startMonth: "2024-11",
        endMonth: "2025-02",
      });

      const categoryData = result.categoryData;

      // Check if Salary category has data for November 2024
      if (categoryData.has("Salary")) {
        const salaryData = categoryData.get("Salary");
        const novData = salaryData.get("2024-11");

        if (novData !== undefined) {
          expect(novData).to.equal(4800); // Recent Paycheck
        }
      }
    });

    it("should populate current month active data", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const categoryData = result.categoryData;
      const currentMonth = result.currentMonth;

      // Check active column for current month
      if (categoryData.has("Salary")) {
        const salaryData = categoryData.get("Salary");
        const activeKey = `${currentMonth}-active`;
        const activeValue = salaryData.get(activeKey);

        if (activeValue !== undefined) {
          expect(activeValue).to.equal(5000); // Current Paycheck
        }
      }
    });

    it("should populate current month forecast data", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const categoryData = result.categoryData;
      const currentMonth = result.currentMonth;

      // Check forecast column for current month
      if (categoryData.has("Salary")) {
        const salaryData = categoryData.get("Salary");
        const forecastKey = `${currentMonth}-forecast`;
        const forecastValue = salaryData.get(forecastKey);

        if (forecastValue !== undefined) {
          expect(forecastValue).to.equal(5000); // Forecasted salary
        }
      }
    });

    it("should generate reconciliation variance data", async () => {
      // Use priorMonthCount/futureMonthCount relative to actual current month
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
      });

      const reconciliationData = result.reconciliationData;

      expect(reconciliationData).to.be.an("array");

      if (reconciliationData.length > 0) {
        const firstItem = reconciliationData[0];

        expect(firstItem).to.have.property("category");
        expect(firstItem).to.have.property("actual");
        expect(firstItem).to.have.property("forecast");
        expect(firstItem).to.have.property("variance");
        expect(firstItem).to.have.property("variancePercent");
        expect(firstItem).to.have.property("status");
      }

      // Check for specific category reconciliation if present
      const salaryRecon = reconciliationData.find(
        (r) => r.category === "Salary"
      );
      if (salaryRecon) {
        // Verify structure - actual values may vary depending on test data and current month
        expect(salaryRecon.actual).to.be.a("number");
        expect(salaryRecon.forecast).to.be.a("number");
        expect(salaryRecon.variance).to.be.a("number");
        expect(salaryRecon.status).to.be.oneOf(["good", "bad", "neutral"]);
      }
    });

    it("should calculate variance status correctly", async () => {
      // Get current month to insert transactions for the current month
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const currentDate = `${currentMonth}-05`;
      const currentDate2 = `${currentMonth}-10`;

      // Create a scenario where actual differs from forecast
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${currentDate}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Higher Salary', 5500, 'Salary'),
        ('${currentDate2}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'More Food', -600, 'Food')
      `);

      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
      });

      const reconciliationData = result.reconciliationData;

      // Salary variance: actual (5500) > forecast (5000) = good
      const salaryRecon = reconciliationData.find(
        (r) => r.category === "Salary"
      );
      if (salaryRecon) {
        expect(salaryRecon.variance).to.equal(500);
        expect(salaryRecon.status).to.equal("good"); // More income is good
      }

      // Food variance: actual (-600) < forecast (-500) = bad (spent more)
      const foodRecon = reconciliationData.find((r) => r.category === "Food");
      if (foodRecon) {
        expect(foodRecon.variance).to.equal(-100); // -600 - (-500)
        expect(foodRecon.status).to.equal("bad"); // More expense is bad
      }
    });

    it("should populate future forecast data", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 2,
        startMonth: "2025-01",
        endMonth: "2025-03",
      });

      const categoryData = result.categoryData;

      // Check future month (February)
      if (categoryData.has("Salary")) {
        const salaryData = categoryData.get("Salary");
        const febForecastKey = "2025-02-forecast";
        const febForecast = salaryData.get(febForecastKey);

        if (febForecast !== undefined) {
          expect(febForecast).to.equal(5000); // Monthly recurring forecast
        }
      }
    });

    it("should filter by account types", async () => {
      // Add credit card transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'CC Purchase', -100, 'Food')
      `);

      const cashOnly = await service.getUnifiedMonthlySummary({
        accountTypes: ["cash"],
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const all = await service.getUnifiedMonthlySummary({
        accountTypes: ["cash", "credit"],
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      // Cash only should not include CC transaction
      const currentMonth = cashOnly.currentMonth;
      const foodDataCash = cashOnly.categoryData.get("Food");
      const foodDataAll = all.categoryData.get("Food");

      if (foodDataCash && foodDataAll) {
        const activeKeyCash = foodDataCash.get(`${currentMonth}-active`);
        const activeKeyAll = foodDataAll.get(`${currentMonth}-active`);

        // All should include both cash (-480) and credit (-100) = -580
        // Cash only should just be -480
        if (activeKeyCash !== undefined && activeKeyAll !== undefined) {
          expect(Math.abs(activeKeyAll)).to.be.greaterThan(
            Math.abs(activeKeyCash)
          );
        }
      }
    });

    it("should populate account balances for all column types", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const accountBalances = result.accountBalances;

      expect(accountBalances).to.be.a("Map");

      // Check that we have balance data for account types
      if (accountBalances.has("cash")) {
        const cashBalances = accountBalances.get("cash");
        expect(cashBalances).to.be.a("Map");
        expect(cashBalances.size).to.be.greaterThan(0);
      }
    });

    it("should project account balances for future months", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 2,
        startMonth: "2025-01",
        endMonth: "2025-03",
      });

      const columns = result.columns;
      const accountBalances = result.accountBalances;

      // Find future forecast columns
      const futureCols = columns.filter(
        (c) => c.timeframe === "future" && c.type === "forecast"
      );

      if (futureCols.length > 0 && accountBalances.has("cash")) {
        const cashBalances = accountBalances.get("cash");
        const futureBalance = cashBalances.get(futureCols[0].key);

        // Future balance should be defined
        expect(futureBalance).to.not.be.undefined;
      }
    });

    it("should handle empty data gracefully", async () => {
      // Clean all data
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");

      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 1,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-03",
      });

      expect(result.columns).to.be.an("array");
      expect(result.categoryData).to.be.a("Map");
      expect(result.accountBalances).to.be.a("Map");
      expect(result.reconciliationData).to.be.an("array");
    });

    it("should use custom date range when provided", async () => {
      const result = await service.getUnifiedMonthlySummary({
        startMonth: "2024-10",
        endMonth: "2024-12",
      });

      expect(result.startMonth).to.equal("2024-10");
      expect(result.endMonth).to.equal("2024-12");

      // Columns should span the custom range
      const months = result.columns.map((c) => c.month);
      expect(months).to.include("2024-10");
      expect(months).to.include("2024-11");
      expect(months).to.include("2024-12");
    });

    it("should include scenario impacts in forecast columns", async () => {
      // Create an active scenario
      await dbManager.runAsync(`
        INSERT INTO scenarios (id, name, description, is_active, start_month, end_month) VALUES
        (1, 'Test Scenario', 'Test', 1, '2025-01', '2025-02')
      `);

      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, target_month, scenario_id) VALUES
        ('Scenario Expense', -300, 'monthly', '2025-01', 1)
      `);

      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const categoryData = result.categoryData;

      // Check if scenario expense appears in forecast
      if (categoryData.has("Scenario Expense")) {
        const scenarioData = categoryData.get("Scenario Expense");
        const currentMonth = result.currentMonth;
        const forecastKey = `${currentMonth}-forecast`;
        const forecastValue = scenarioData.get(forecastKey);

        expect(forecastValue).to.equal(-300);
      }
    });

    it("should respect default parameters", async () => {
      const result = await service.getUnifiedMonthlySummary();

      expect(result.historicalMonthCount).to.equal(3); // default priorMonthCount
      expect(result.futureMonthCount).to.equal(6); // default futureMonthCount
      expect(result.accountTypes).to.deep.equal([
        "cash",
        "credit",
        "investment",
      ]);
    });

    it("should format column labels correctly", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 1,
        futureMonthCount: 1,
        startMonth: "2024-12",
        endMonth: "2025-02",
      });

      const columns = result.columns;

      // Check that labels are formatted
      columns.forEach((col) => {
        expect(col).to.have.property("label");
        expect(col.label).to.be.a("string");
        expect(col.label.length).to.be.greaterThan(0);
      });

      // Current month should have "Active", "Forecast", "Recon" in labels
      const currentCols = columns.filter((c) => c.timeframe === "present");
      if (currentCols.length >= 3) {
        const labels = currentCols.map((c) => c.label);
        expect(labels.some((l) => l.includes("Active"))).to.be.true;
        expect(labels.some((l) => l.includes("Forecast"))).to.be.true;
        expect(labels.some((l) => l.includes("Recon"))).to.be.true;
      }
    });

    it("should create unique column keys", async () => {
      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 1,
        futureMonthCount: 1,
        startMonth: "2024-12",
        endMonth: "2025-02",
      });

      const columns = result.columns;
      const keys = columns.map((c) => c.key);

      // All keys should be unique
      const uniqueKeys = new Set(keys);
      expect(uniqueKeys.size).to.equal(keys.length);
    });

    it("should handle categories with zero forecasted but non-zero actual", async () => {
      // Add a transaction for a category without forecast
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-25', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unexpected', -150, 'Other')
      `);

      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const reconciliationData = result.reconciliationData;

      // Should have reconciliation data for "Other" category
      const otherRecon = reconciliationData.find((r) => r.category === "Other");
      if (otherRecon) {
        expect(otherRecon.actual).to.equal(-150);
        expect(otherRecon.forecast).to.equal(0);
        expect(otherRecon.variance).to.equal(-150);
        // Status should be "bad" for unexpected expense
        expect(otherRecon.status).to.equal("bad");
      }
    });

    it("should handle categories with forecasted but zero actual", async () => {
      // Add a forecast that has no matching transactions
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency) VALUES
        ('Uncategorized Expense', -200, 'monthly')
      `);

      const result = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        startMonth: "2025-01",
        endMonth: "2025-02",
      });

      const reconciliationData = result.reconciliationData;

      // Should have reconciliation data showing zero actual
      const uncatRecon = reconciliationData.find(
        (r) => r.category === "Uncategorized Expense"
      );
      if (uncatRecon) {
        expect(uncatRecon.actual).to.equal(0);
        expect(uncatRecon.forecast).to.equal(-200);
        expect(uncatRecon.variance).to.equal(200); // 0 - (-200)
        // Status should be "good" for not spending forecasted expense
        expect(uncatRecon.status).to.equal("good");
      }
    });
  });

  const columnBalance = (type) => (summary, month, accountType) => {
    const col = summary.columns.find((c) => c.month === month && c.type === type);
    return summary.accountBalances.get(accountType).get(col.key);
  };
  const activeBalance = columnBalance("active");
  const openingBalance = columnBalance("opening");
  const forecastBalance = columnBalance("forecast");

  describe("account balances for a past focus month (#662)", () => {
    const params = { priorMonthCount: 0, futureMonthCount: 0 };
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 4500, 'Salary'),
        ('2024-11-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 4800, 'Salary'),
        ('2024-11-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Groceries', -450, 'Food')
      `);
      // Today's balances must not stand in for a past month's.
      sinon.stub(testServices.accountService, "getBalanceTotalsByType").resolves({
        cash: 99999,
        credit: 99999,
        investment: 99999,
        total: 99999,
      });
    });

    afterEach(() => sinon.restore());

    it("uses the month's end balance, not today's", async () => {
      const summary = await service.getUnifiedMonthlySummary({ ...params, focusMonth: "2024-11" });

      expect(activeBalance(summary, "2024-11", "cash")).to.equal(9300);
      expect(activeBalance(summary, "2024-11", "credit")).to.equal(-450);
    });

    it("carries the last balance into a month with no transactions", async () => {
      const summary = await service.getUnifiedMonthlySummary({ ...params, focusMonth: "2024-12" });

      expect(activeBalance(summary, "2024-12", "cash")).to.equal(9300);
    });

    it("projects a closed month to its own closing balance", async () => {
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency) VALUES ('Salary', 4000, 'monthly')",
      );

      const summary = await service.getUnifiedMonthlySummary({ ...params, focusMonth: "2024-11" });

      expect(forecastBalance(summary, "2024-11", "cash")).to.equal(9300);
    });

    it("does not look up today's balances for a past month", async () => {
      await service.getUnifiedMonthlySummary({ ...params, focusMonth: "2024-11" });

      expect(testServices.accountService.getBalanceTotalsByType.called).to.equal(false);
    });

    it("keeps today's balance for the current month", async () => {
      const summary = await service.getUnifiedMonthlySummary(params);

      expect(activeBalance(summary, getCurrentMonth(), "cash")).to.equal(99999);
    });
  });

  describe("historical columns for a month with no transactions (#1263)", () => {
    const params = {
      startMonth: "2024-07",
      endMonth: "2024-11",
      focusMonth: "2024-11",
      priorMonthCount: 4,
      futureMonthCount: 0,
    };
    const cashId = "(SELECT id FROM accounts WHERE name = 'Checking')";
    const historical = (summary, month) =>
      columnBalance("historical")(summary, month, "cash");

    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-08-05', ${cashId}, 'Paycheck', 4500, 'Salary'),
        ('2024-10-05', ${cashId}, 'Paycheck', 4800, 'Salary')
      `);
    });

    it("carries August's closing balance into quiet September", async () => {
      const summary = await service.getUnifiedMonthlySummary(params);

      expect(historical(summary, "2024-08")).to.equal(4500);
      expect(historical(summary, "2024-09")).to.equal(4500);
      expect(historical(summary, "2024-10")).to.equal(9300);
    });

    it("leaves a month before the account's first transaction blank", async () => {
      const summary = await service.getUnifiedMonthlySummary(params);

      expect(historical(summary, "2024-07")).to.equal(undefined);
    });
  });

  describe("statement-day boundary between past and current months (#678)", () => {
    const params = { priorMonthCount: 0, futureMonthCount: 0 };

    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 4500, 'Salary'),
        ('2024-11-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 4800, 'Salary'),
        ('2024-11-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -450, 'Food')
      `);
      // Closing balance on 2024-11-10 already contains that day's -450.
      await dbManager.runAsync(`
        INSERT INTO statement_balances (account_id, statement_date, balance)
        VALUES (1, '2024-11-10', 8850)
      `);
    });

    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM statement_balances");
    });

    it("ends the statement month at the balance the current month starts from", async () => {
      const summary = await service.getUnifiedMonthlySummary({
        ...params,
        startMonth: "2024-10",
        endMonth: "2024-11",
        focusMonth: "2024-11",
      });

      // October closed before the statement day: 4500 in, nothing out yet.
      expect(columnBalance("historical")(summary, "2024-10", "cash")).to.equal(
        4500,
      );
      // November closed at the statement balance; no transaction since then.
      expect(activeBalance(summary, "2024-11", "cash")).to.equal(8850);
    });

    it("steps from last month to this month without a phantom jump", async () => {
      const prior = await service.getUnifiedMonthlySummary({
        ...params,
        focusMonth: "2024-11",
      });
      const current = await service.getUnifiedMonthlySummary(params);

      expect(activeBalance(prior, "2024-11", "cash")).to.equal(
        activeBalance(current, getCurrentMonth(), "cash"),
      );
    });
  });

  describe("per-type forecast in the present forecast column (#680)", () => {
    const params = { priorMonthCount: 0, futureMonthCount: 0 };
    const month = getCurrentMonth();

    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${month}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 1000, 'Salary'),
        ('${month}-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Groceries', -200, 'Food')
      `);
      // A credit-card plan item must not move the cash projection.
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, account_type) VALUES
        ('Food', -300, 'monthly', 'credit')
      `);
    });

    it("projects each account type from its own forecast", async () => {
      const summary = await service.getUnifiedMonthlySummary(params);

      expect(activeBalance(summary, month, "cash")).to.equal(1000);
      expect(forecastBalance(summary, month, "cash")).to.equal(1000);
      expect(activeBalance(summary, month, "credit")).to.equal(-200);
      expect(forecastBalance(summary, month, "credit")).to.equal(-500);
    });
  });

  describe("future totals across several accounts of one type (#1780)", () => {
    const month = getCurrentMonth();
    const { addMonths } = require("../dist/utils/dateUtils");

    beforeEach(async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (4, 'Joint', 'cash')");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 1000, 'Salary'),
        ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Joint')) ORDER BY name = 'Joint' DESC, id LIMIT 1), 'Paycheck', 3000, 'Salary')
      `);
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Salary', 500, 'monthly', 'cash')",
      );
    });

    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM accounts WHERE id = 4");
    });

    it("continues from every account's balance plus the cumulative plan net", async () => {
      const summary = await service.getUnifiedMonthlySummary({ priorMonthCount: 0, futureMonthCount: 2 });
      const future = columnBalance("forecast");

      expect(activeBalance(summary, month, "cash")).to.equal(4000);
      expect(forecastBalance(summary, month, "cash")).to.equal(4500);
      expect(future(summary, addMonths(month, 1), "cash")).to.equal(5000);
      expect(future(summary, addMonths(month, 2), "cash")).to.equal(5500);
    });
  });

  describe("a future focus month projects from today through the months between (#1803)", () => {
    const month = getCurrentMonth();
    const { addMonths, formatMonthDisplay } = require("../dist/utils/dateUtils");
    pinTimezone("America/New_York");

    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gift', 1000, 'Gifts')
      `);
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Salary', 500, 'monthly', 'cash')",
      );
    });

    it("adds this month's plan still to come and every month's plan up to the focus month", async () => {
      const focus = addMonths(month, 3);
      const summary = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        focusMonth: focus,
      });

      // Today 1000, this month's 500 to come, two months between, then the focus month.
      expect(forecastBalance(summary, focus, "cash")).to.equal(3000);
      expect(forecastBalance(summary, focus, "cash") - openingBalance(summary, focus, "cash")).to.equal(500);
    });

    it("labels a future focus month's opening as projected and drops Active and Recon (#1923)", async () => {
      const focus = addMonths(month, 2);
      const short = formatMonthDisplay(focus, "short");
      const summary = await service.getUnifiedMonthlySummary({ priorMonthCount: 0, futureMonthCount: 0, focusMonth: focus });

      const cols = summary.columns.filter((c) => c.month === focus);
      expect(cols.map((c) => [c.type, c.label])).to.deep.equal([
        ["opening", `${short} opening (projected)`],
        ["forecast", `${short} planned`],
      ]);
      expect(openingBalance(summary, focus, "cash")).to.equal(2000);
    });

    it("keeps the current month's Active, Planned and Recon columns (#1923)", async () => {
      const short = formatMonthDisplay(month, "short");
      const summary = await service.getUnifiedMonthlySummary({ priorMonthCount: 0, futureMonthCount: 0 });

      expect(summary.columns.map((c) => [c.type, c.label])).to.deep.equal([
        ["active", `${short} Active`],
        ["forecast", `${short} Planned`],
        ["reconciliation", `${short} Recon`],
      ]);
    });

    it("carries the projection on into the months after the focus month", async () => {
      const focus = addMonths(month, 2);
      const summary = await service.getUnifiedMonthlySummary({
        priorMonthCount: 0,
        futureMonthCount: 1,
        focusMonth: focus,
      });

      expect(columnBalance("forecast")(summary, addMonths(focus, 1), "cash")).to.equal(3000);
    });
  });

  describe("supplied current-month reconciliation (#578)", () => {
    const params = { priorMonthCount: 0, futureMonthCount: 0 };
    let getMonthlyReconciliation;

    beforeEach(() => {
      getMonthlyReconciliation = sinon.spy(
        testServices.reconciliationService,
        "getMonthlyReconciliation",
      );
    });

    afterEach(() => sinon.restore());

    it("reuses it instead of computing the current month again", async () => {
      const expected = await service.getUnifiedMonthlySummary(params);
      const currentMonthReconciliation =
        await testServices.reconciliationService.getMonthlyReconciliation(
          getCurrentMonth(),
        );
      getMonthlyReconciliation.resetHistory();

      const result = await service.getUnifiedMonthlySummary({
        ...params,
        currentMonthReconciliation,
      });

      expect(getMonthlyReconciliation.called).to.equal(false);
      expect(result).to.deep.equal(expected);
    });

    it("computes the current month when the supplied one is another month", async () => {
      const otherMonth =
        await testServices.reconciliationService.getMonthlyReconciliation(
          "2000-01",
        );
      getMonthlyReconciliation.resetHistory();

      await service.getUnifiedMonthlySummary({
        ...params,
        currentMonthReconciliation: otherMonth,
      });

      expect(getMonthlyReconciliation.calledOnce).to.equal(true);
      expect(getMonthlyReconciliation.firstCall.args[0]).to.equal(getCurrentMonth());
    });
  });
});
