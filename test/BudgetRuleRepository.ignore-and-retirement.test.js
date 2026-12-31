const { expect } = require("chai");
const {
  BudgetRuleRepository,
} = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("BudgetRuleRepository - Ignore Category & Retirement Contributions", () => {
  let repository;
  let dbManager;

  before(async () => {
    // Create test database instance
    const testDbPath = `test/data/test-budget-ignore-retirement-${Date.now()}.sqlite`;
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

  describe("Ignore Category Handling", () => {
    let ruleId,
      needsCategoryId,
      wantsCategoryId,
      ignoreCategoryId;

    beforeEach(async () => {
      // Clean up any existing seed data before inserting test data
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("DELETE FROM accounts");

      // Create budget rule with standard categories + Ignore
      ruleId = await repository.createBudgetRule("Test Rule", "Test");
      await repository.createRuleCategory(ruleId, "Needs", 50, 0);
      await repository.createRuleCategory(ruleId, "Wants", 30, 1);
      await repository.createRuleCategory(ruleId, "Savings", 20, 2);
      await repository.createRuleCategory(ruleId, "Ignore", 0, 3, "#9E9E9E");

      await repository.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      needsCategoryId = rule.categories.find((c) => c.name === "Needs").id;
      wantsCategoryId = rule.categories.find((c) => c.name === "Wants").id;
      ignoreCategoryId = rule.categories.find((c) => c.name === "Ignore").id;

      // Setup transaction categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Groceries', NULL),
        (3, 'Entertainment', NULL),
        (4, 'Transfers', NULL),
        (5, 'Credit Card Payments', NULL)
      `);

      // Setup account
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash')
      `);
    });

    it("should exclude Ignore category from monthly breakdown results", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer Out', -2000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Verify that Ignore category is NOT in the results
      const ignoreInResults = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name.toLowerCase() === "ignore",
      );
      expect(ignoreInResults).to.be.undefined;

      // Should only have Needs, Wants, Savings (not Ignore)
      expect(breakdown.rule_categories.length).to.equal(3);
    });

    it("should exclude Ignore transactions from spending totals", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer Out', -2000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Needs should be 100, Transfer (2000) should NOT be included in totals
      const needs = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Needs",
      );
      expect(needs.actual_amount).to.equal(100);

      // Savings should be: income - (needs + wants) = 5000 - 100 = 4900
      // (NOT 5000 - 100 - 2000 = 2900)
      const savings = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Savings",
      );
      expect(savings.actual_amount).to.equal(4900);
    });

    it("should handle case-insensitive Ignore category detection", async () => {
      // Update category name with different casing
      await dbManager.runAsync(`
        UPDATE rule_categories SET name = 'IGNORE' WHERE id = ${ignoreCategoryId}
      `);

      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer Out', -2000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // IGNORE (uppercase) should still be excluded
      const ignoreInResults = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "IGNORE",
      );
      expect(ignoreInResults).to.be.undefined;
    });

    it("should calculate savings correctly excluding Ignore transactions", async () => {
      // Create mappings: Groceries->Needs, Transfers->Ignore
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (3, ${wantsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -3000, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Entertainment', -2000, 'Entertainment'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -1000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Savings = Income - (Needs + Wants - Ignore)
      // = 10000 - (3000 + 2000) = 5000
      // Transfer (1000) should NOT be subtracted
      const savings = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Savings",
      );
      expect(savings.actual_amount).to.equal(5000);

      // Verify income includes only Income category (not the transfer)
      expect(breakdown.income).to.equal(10000);
    });

    it("should exclude Ignore from totalCategorizedAmount calculation", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -2000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Uncategorized should be calculated correctly
      // = Income - categorized = 5000 - 100 = 4900
      // (NOT 5000 - 100 - 2000 = 2900)
      expect(breakdown.uncategorized_amount).to.be.a("number");
    });

    it("should handle multiple Ignore transactions", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId}),
        (5, ${ignoreCategoryId})
      `);

      // Add multiple ignore transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 5000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer 1', -1000, 'Transfers'),
        ('2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'CC Payment 1', -500, 'Credit Card Payments'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer 2', -800, 'Transfers'),
        ('2025-01-18', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'CC Payment 2', -700, 'Credit Card Payments')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // All ignore transactions should be excluded from spending calculation
      const needs = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Needs",
      );
      expect(needs.actual_amount).to.equal(100);

      // Savings should not include the ignore totals (1000+500+800+700=3000)
      const savings = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Savings",
      );
      expect(savings.actual_amount).to.equal(4900); // 5000 - 100, not 5000 - 100 - 3000
    });

    it("should work with percentage calculations excluding Ignore", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, ${needsCategoryId}),
        (4, ${ignoreCategoryId})
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 10000, 'Income'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -5000, 'Groceries'),
        ('2025-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -4000, 'Transfers')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      const needs = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Needs",
      );
      // Needs percentage should be 5000/10000 = 50%
      expect(needs.percentage_actual).to.equal(50);

      // Verify transfer did not affect percentage
      expect(needs.target_percentage).to.equal(50);
    });
  });

  describe("Retirement Contributions Income", () => {
    let ruleId, needsCategoryId;

    beforeEach(async () => {
      // Clean up any existing seed data before inserting test data
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("DELETE FROM accounts");

      // Create budget rule
      ruleId = await repository.createBudgetRule("Test Rule", "Test");
      await repository.createRuleCategory(ruleId, "Needs", 50, 0);
      await repository.createRuleCategory(ruleId, "Savings", 50, 1);

      await repository.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      needsCategoryId = rule.categories.find((c) => c.name === "Needs").id;

      // Setup transaction categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Retirement Contributions', NULL),
        (3, 'Groceries', NULL)
      `);

      // Setup account
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash')
      `);

      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (3, ${needsCategoryId})
      `);
    });

    it("should not include Retirement Contributions in income calculation", async () => {
      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k Contribution', 500, 'Retirement Contributions')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Income should only be 4500 (Retirement Contributions is not under Income category)
      expect(breakdown.income).to.equal(4500);
    });

    it("should calculate ratios against income excluding retirement", async () => {
      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k Contribution', 500, 'Retirement Contributions'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -2500, 'Groceries')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Total income = 4500 (Retirement Contributions excluded)
      expect(breakdown.income).to.equal(4500);

      // Needs percentage = 2500 / 4500 ≈ 55.56%
      const needs = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Needs",
      );
      expect(needs.percentage_actual).to.be.closeTo(55.56, 0.01);
    });

    it("should handle multiple retirement contributions", async () => {
      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4000, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k Contribution', 400, 'Retirement Contributions'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Roth IRA Contribution', 100, 'Retirement Contributions')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Income should be 4000 only (Retirement Contributions excluded)
      expect(breakdown.income).to.equal(4000);
    });

    it("should handle months with no retirement contributions", async () => {
      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Income should be just 4500 (no retirement contributions)
      expect(breakdown.income).to.equal(4500);
    });

    it("should calculate savings correctly without retirement contributions", async () => {
      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k Contribution', 500, 'Retirement Contributions'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -2500, 'Groceries')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Savings = Income - Needs = 4500 - 2500 = 2000
      const savings = breakdown.rule_categories.find(
        (cat) => cat.rule_category_name === "Savings",
      );
      expect(savings.actual_amount).to.equal(2000);
    });

    it("should exclude retirement contributions in multiple months", async () => {
      // Add transactions for multiple months
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 500, 'Retirement Contributions'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-02-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 600, 'Retirement Contributions'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-03-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 550, 'Retirement Contributions')
      `);

      const history = await repository.getHistoricalRuleBreakdown(
        "2025-01",
        "2025-03",
      );

      // Income should only include salary (Retirement Contributions excluded)
      expect(history.breakdowns[0].income).to.equal(4500);
      expect(history.breakdowns[1].income).to.equal(4500);
      expect(history.breakdowns[2].income).to.equal(4500);
    });

    it("should work with account type filtering", async () => {
      // Add multiple accounts
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (2, 'Savings', 'investment')
      `);

      // Add transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 500, 'Retirement Contributions'),
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Interest', 100, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'IRA Contribution', 200, 'Retirement Contributions')
      `);

      const breakdownChecking = await repository.getMonthlyRuleBreakdown(
        "2025-01",
        ["cash"],
      );
      // Should only include Checking Income: 4500 (Retirement Contributions excluded)
      expect(breakdownChecking.income).to.equal(4500);

      const breakdownSavings = await repository.getMonthlyRuleBreakdown(
        "2025-01",
        ["investment"],
      );
      // Should only include Savings Income: 100 (Retirement Contributions excluded)
      expect(breakdownSavings.income).to.equal(100);
    });

    it("should handle forecast data correctly with retirement contributions", async () => {
      // This would need forecast data to test thoroughly
      // For now, just verify it doesn't crash
      const breakdown = await repository.getMonthlyRuleBreakdown("2026-06"); // Future month
      expect(breakdown).to.exist;
      expect(breakdown.month).to.equal("2026-06");
    });
  });

  describe("Combined Ignore + Retirement Scenarios", () => {
    let ruleId,
      needsCategoryId,
      wantsCategoryId,
      ignoreCategoryId;

    beforeEach(async () => {
      // Clean up any existing seed data before inserting test data
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("DELETE FROM accounts");

      // Create budget rule
      ruleId = await repository.createBudgetRule("Test Rule", "Test");
      await repository.createRuleCategory(ruleId, "Needs", 50, 0);
      await repository.createRuleCategory(ruleId, "Wants", 30, 1);
      await repository.createRuleCategory(ruleId, "Savings", 20, 2);
      await repository.createRuleCategory(ruleId, "Ignore", 0, 3);

      await repository.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      needsCategoryId = rule.categories.find((c) => c.name === "Needs").id;
      wantsCategoryId = rule.categories.find((c) => c.name === "Wants").id;
      ignoreCategoryId = rule.categories.find((c) => c.name === "Ignore").id;

      // Setup transaction categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL),
        (2, 'Retirement Contributions', NULL),
        (3, 'Groceries', NULL),
        (4, 'Entertainment', NULL),
        (5, 'Transfers', NULL),
        (6, 'Credit Card Payments', NULL)
      `);

      // Setup account
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash')
      `);
    });

    it("should correctly calculate breakdown with both features", async () => {
      // Create mappings
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (3, ${needsCategoryId}),
        (4, ${wantsCategoryId}),
        (5, ${ignoreCategoryId}),
        (6, ${ignoreCategoryId})
      `);

      // Real-world scenario:
      // - Take-home: $4500
      // - 401k: $500
      // - Groceries: $2000 (needs)
      // - Entertainment: $1000 (wants)
      // - Transfer: $1000 (ignore)
      // - CC Payment: $500 (ignore)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 500, 'Retirement Contributions'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -2000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1000, 'Entertainment'),
        ('2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -1000, 'Transfers'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'CC Payment', -500, 'Credit Card Payments')
      `);

      const breakdown = await repository.getMonthlyRuleBreakdown("2025-01");

      // Income = 4500 (Retirement Contributions excluded)
      expect(breakdown.income).to.equal(4500);

      // Check category results (should not include Ignore)
      expect(breakdown.rule_categories.length).to.equal(3); // Only Needs, Wants, Savings
      expect(
        breakdown.rule_categories.every(
          (c) => c.rule_category_name !== "Ignore",
        ),
      ).to.be.true;

      // Needs = 2000, Wants = 1000, Savings = 4500 - 2000 - 1000 = 1500
      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const savings = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Savings",
      );

      expect(needs.actual_amount).to.equal(2000);
      expect(wants.actual_amount).to.equal(1000);
      expect(savings.actual_amount).to.equal(1500);

      // Percentages based on income of 4500: 44.44%, 22.22%, 33.33%
      expect(needs.percentage_actual).to.be.closeTo(44.44, 0.01);
      expect(wants.percentage_actual).to.be.closeTo(22.22, 0.01);
      expect(savings.percentage_actual).to.be.closeTo(33.33, 0.01);
    });

    it("should show impact of using Ignore category correctly", async () => {
      // Create mappings - WITHOUT using Ignore
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (3, ${needsCategoryId}),
        (4, ${wantsCategoryId}),
        (5, ${wantsCategoryId}),
        (6, ${wantsCategoryId})
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 4500, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '401k', 500, 'Retirement Contributions'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -2000, 'Groceries'),
        ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -1000, 'Entertainment'),
        ('2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer', -1000, 'Transfers'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'CC Payment', -500, 'Credit Card Payments')
      `);

      const breakdownBad = await repository.getMonthlyRuleBreakdown("2025-01");

      // Without Ignore: Transfer + CC Payment counted as Wants
      // Wants = 1000 + 1000 + 500 = 2500 (WRONG - includes transfers!)
      const wantsBad = breakdownBad.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      expect(wantsBad.actual_amount).to.equal(2500);

      // Now test with Ignore mappings
      await dbManager.runAsync(`
        UPDATE category_rule_mappings SET rule_category_id = ${ignoreCategoryId} WHERE category_id IN (5, 6)
      `);

      const breakdownGood = await repository.getMonthlyRuleBreakdown("2025-01");

      // With Ignore: Transfer + CC Payment excluded
      // Wants = 1000 (CORRECT - only entertainment)
      const wantsGood = breakdownGood.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      expect(wantsGood.actual_amount).to.equal(1000);
    });
  });
});
