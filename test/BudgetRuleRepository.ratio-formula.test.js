const { expect } = require("chai");
const {
  BudgetRuleRepository,
} = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("BudgetRuleRepository - Budget Ratio Formula", () => {
  let repository;
  let dbManager;

  before(async () => {
    // Create test database instance
    const testDbPath = `test/data/test-budget-ratio-formula-${Date.now()}.sqlite`;
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    repository = new BudgetRuleRepository(dbManager);

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up all test data
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  describe("Budget Ratio Formula: S_a = max(0, I - (N + W + S_e))", () => {
    let ruleId, needsCategoryId, wantsCategoryId, savingsCategoryId;

    beforeEach(async () => {
      // Clean up any existing seed data before inserting test data
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("DELETE FROM accounts");

      // Create budget rule with 50/30/20 split
      ruleId = await repository.createBudgetRule("Test Budget Rule", "Test");
      await repository.createRuleCategory(ruleId, "Needs", 50, 0);
      await repository.createRuleCategory(ruleId, "Wants", 30, 1);
      await repository.createRuleCategory(ruleId, "Savings", 20, 2);

      await repository.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      needsCategoryId = rule.categories.find((c) => c.name === "Needs").id;
      wantsCategoryId = rule.categories.find((c) => c.name === "Wants").id;
      savingsCategoryId = rule.categories.find((c) => c.name === "Savings").id;

      // Setup transaction categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Groceries', NULL),
        (3, 'Entertainment', NULL),
        (4, 'Savings Account Transfer', NULL)
      `);

      // Setup account
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash')
      `);

      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (3, ${wantsCategoryId}),
        (4, ${savingsCategoryId})
      `);
    });

    it("should ensure ratios always sum to 100%", async () => {
      // Test scenario: Normal spending
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -4000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -2000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings Transfer', -1000, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Calculate sum of ratios
      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );

      // Should sum to exactly 100% (using largest remainder method)
      expect(ratioSum).to.equal(100);
    });

    it("should calculate explicit savings (S_e) from transactions", async () => {
      // I = 10000, N = 4000, W = 2000, S_e = 1000 (explicit)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -4000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -2000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings Transfer', -1000, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // S_e = 1000 (from transaction)
      // S_a = max(0, 10000 - 4000 - 2000 - 1000) = 3000
      // Total Savings = 1000 + 3000 = 4000
      expect(savings.actual_amount).to.equal(4000);
    });

    it("should calculate automatic savings (S_a) correctly", async () => {
      // I = 10000, N = 4000, W = 2000, S_e = 0
      // S_a = max(0, 10000 - 4000 - 2000 - 0) = 4000
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -4000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -2000, 'Entertainment')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // S_e = 0 (no explicit savings)
      // S_a = max(0, 10000 - 4000 - 2000) = 4000
      // Total Savings = 0 + 4000 = 4000
      expect(savings.actual_amount).to.equal(4000);
    });

    it("should handle overspending without explicit savings (S_a = 0)", async () => {
      // I = 5000, N = 4000, W = 2000, S_e = 0
      // Total spending = 6000 > 5000 (overspending by 1000)
      // S_a = max(0, 5000 - 4000 - 2000 - 0) = 0
      // Total Savings = 0
      // Note: Ratios will exceed 100% when overspending (this is expected)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -4000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -2000, 'Entertainment')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // Check amounts
      expect(needs.actual_amount).to.equal(4000);
      expect(wants.actual_amount).to.equal(2000);
      expect(savings.actual_amount).to.equal(0); // S_e + S_a = 0 + 0

      // Ratios are normalized to sum to exactly 100% (largest remainder method)
      // Total spending = 4000 + 2000 + 0 = 6000
      // 4000/6000 = 66.67%, 2000/6000 = 33.33% -> adjusted to sum to 100
      expect(needs.percentage_actual).to.equal(66.67); // 4000/6000
      expect(wants.percentage_actual).to.equal(33.33); // 2000/6000
      expect(savings.percentage_actual).to.equal(0); // 0/6000

      const ratioSum =
        needs.percentage_actual +
        wants.percentage_actual +
        savings.percentage_actual;
      expect(ratioSum).to.equal(100); // Always sums to exactly 100%
    });

    it("should handle explicit savings with tight budget (minimal S_a)", async () => {
      // I = 5000, N = 3000, W = 1500, S_e = 400
      // Total = 4900 < 5000 (under budget by 100)
      // S_a = max(0, 5000 - 3000 - 1500 - 400) = 100
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -3000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1500, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings', -400, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // S_e = 400, S_a = 100
      // Total Savings = 400 + 100 = 500
      expect(savings.actual_amount).to.equal(500);

      // Verify ratios sum to exactly 100%
      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );
      expect(ratioSum).to.equal(100);

      // Individual ratios (exact values using largest remainder method)
      expect(needs.percentage_actual).to.equal(60); // 3000/5000
      expect(wants.percentage_actual).to.equal(30); // 1500/5000
      expect(savings.percentage_actual).to.equal(10); // 500/5000
    });

    it("should handle no spending (100% savings)", async () => {
      // I = 10000, N = 0, W = 0, S_e = 0
      // S_a = max(0, 10000 - 0 - 0 - 0) = 10000
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      expect(needs.actual_amount).to.equal(0);
      expect(wants.actual_amount).to.equal(0);
      expect(savings.actual_amount).to.equal(10000);

      // Ratios: 0% + 0% + 100% = 100%
      expect(needs.percentage_actual).to.equal(0);
      expect(wants.percentage_actual).to.equal(0);
      expect(savings.percentage_actual).to.equal(100);

      const ratioSum =
        needs.percentage_actual +
        wants.percentage_actual +
        savings.percentage_actual;
      expect(ratioSum).to.equal(100);
    });

    it("should handle multiple explicit savings transactions", async () => {
      // I = 10000, N = 3000, W = 1000
      // S_e = 1000 + 500 + 300 = 1800
      // S_a = max(0, 10000 - 3000 - 1000 - 1800) = 4200
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -3000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1000, 'Entertainment'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings 1', -1000, 'Savings Account Transfer'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings 2', -500, 'Savings Account Transfer'),
        ('2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings 3', -300, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // Total Savings = 1800 + 4200 = 6000
      expect(savings.actual_amount).to.equal(6000);

      // Verify ratios sum to exactly 100%
      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );
      expect(ratioSum).to.equal(100);
    });

    it("should handle zero income (ratios normalized to 100%)", async () => {
      // Edge case: no income but have spending (e.g., living on credit)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      expect(breakdown.income).to.equal(0);

      // Percentages are normalized to sum to 100% based on actual spending
      // Needs = 100, Wants = 0, Savings = 0 -> Needs = 100%
      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      expect(needs.percentage_actual).to.equal(100);
    });

    it("should validate formula: N + W + (S_e + S_a) = I", async () => {
      // Test that total spending always equals income
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 8000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -2500, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1500, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings Transfer', -750, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // N + W + S_total should equal I
      const totalSpending =
        needs.actual_amount + wants.actual_amount + savings.actual_amount;
      expect(totalSpending).to.equal(breakdown.income);

      // Therefore ratios must sum to exactly 100%
      const ratioSum =
        needs.percentage_actual +
        wants.percentage_actual +
        savings.percentage_actual;
      expect(ratioSum).to.equal(100);
    });

    it("should handle floating point precision correctly", async () => {
      // Use numbers that might cause floating point issues
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 3333.33, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -1111.11, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -666.67, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings Transfer', -222.22, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );

      // Should sum to exactly 100% (using largest remainder method)
      expect(ratioSum).to.equal(100);
    });

    it("should work correctly with Ignore category present", async () => {
      // Add Ignore category
      const ignoreCategoryId = await repository.createRuleCategory(
        ruleId,
        "Ignore",
        0,
        3,
      );

      // Create a transfer category and map to Ignore
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (5, 'Transfers', NULL)
      `);

      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (5, ${ignoreCategoryId})
      `);

      // I = 10000, N = 3000, W = 1000, S_e = 500, Ignored = 2000
      // S_a = max(0, 10000 - 3000 - 1000 - 500) = 5500
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -3000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings', -500, 'Savings Account Transfer'),
        ('2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -2000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Ignore should not appear in results
      const ignoreInResults = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Ignore",
      );
      expect(ignoreInResults).to.be.undefined;

      // Only Needs, Wants, Savings
      expect(breakdown.rule_categories.length).to.equal(3);

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // Total Savings = 500 + 5500 = 6000
      expect(savings.actual_amount).to.equal(6000);

      // Ratios should sum to exactly 100%
      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );
      expect(ratioSum).to.equal(100);
    });
  });

  describe("Edge Cases and Validation", () => {
    let ruleId, needsCategoryId, wantsCategoryId, savingsCategoryId;

    beforeEach(async () => {
      // Clean up any existing seed data before inserting test data
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("DELETE FROM accounts");

      ruleId = await repository.createBudgetRule("Test Rule", "Test");
      await repository.createRuleCategory(ruleId, "Needs", 60, 0);
      await repository.createRuleCategory(ruleId, "Wants", 20, 1);
      await repository.createRuleCategory(ruleId, "Savings", 20, 2);

      await repository.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      needsCategoryId = rule.categories.find((c) => c.name === "Needs").id;
      wantsCategoryId = rule.categories.find((c) => c.name === "Wants").id;
      savingsCategoryId = rule.categories.find((c) => c.name === "Savings").id;

      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Groceries', NULL),
        (3, 'Entertainment', NULL),
        (4, 'Savings Account Transfer', NULL)
      `);

      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash')
      `);

      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (3, ${wantsCategoryId}),
        (4, ${savingsCategoryId})
      `);
    });

    it("should handle exact 100% spending (S_a = 0)", async () => {
      // I = 10000, N = 5000, W = 3000, S_e = 2000
      // S_a = max(0, 10000 - 5000 - 3000 - 2000) = 0
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -5000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -3000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings', -2000, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // Total Savings = 2000 + 0 = 2000
      expect(savings.actual_amount).to.equal(2000);

      const ratioSum = breakdown.rule_categories.reduce(
        (sum, cat) => sum + cat.percentage_actual,
        0,
      );
      expect(ratioSum).to.equal(100);
    });

    it("should never have negative automatic savings", async () => {
      // Test that S_a = max(0, ...) works correctly
      // Overspend scenario
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -4000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -3000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Savings', -1000, 'Savings Account Transfer')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      // S_a should be 0, not negative
      // Total Savings = 1000 + 0 = 1000 (not negative!)
      expect(savings.actual_amount).to.be.at.least(0);
      expect(savings.actual_amount).to.equal(1000);
    });
  });
});
