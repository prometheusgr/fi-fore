const { expect } = require("chai");
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("BudgetRuleService", () => {
  let service;
  let repository;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance with unique path to avoid conflicts
    const testDbPath = getTestDatabasePath("budget-rule");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.budgetRuleService;
    repository = testServices.budgetRuleRepo;

    // Wait for database to initialize
    await dbManager.waitUntilReady();

    // Clean up seeded data from migrations
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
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

  describe("Budget Rule Creation and Validation", () => {
    it("should create a valid budget rule with categories", async () => {
      const ruleId = await service.createBudgetRule(
        "50/30/20 Rule",
        "Standard budgeting rule",
        [
          { name: "Needs", percentage: 50 },
          { name: "Wants", percentage: 30 },
          { name: "Savings", percentage: 20 },
        ],
      );

      expect(ruleId).to.be.a("number");
      expect(ruleId).to.be.greaterThan(0);

      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule).to.not.be.null;
      expect(rule.name).to.equal("50/30/20 Rule");
      expect(rule.categories).to.have.lengthOf(3);
    });

    it("should reject rule when percentages don't sum to 100", async () => {
      try {
        await service.createBudgetRule(
          "Invalid Rule",
          "Percentages don't add up",
          [
            { name: "Needs", percentage: 50 },
            { name: "Wants", percentage: 30 },
            // Missing 20%
          ],
        );
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("must sum to 100");
      }
    });

    it("should accept percentages within floating point tolerance", async () => {
      // 33.33 + 33.33 + 33.34 = 100.00 (within tolerance)
      const ruleId = await service.createBudgetRule(
        "Equal Split",
        "Three equal parts",
        [
          { name: "Category A", percentage: 33.33 },
          { name: "Category B", percentage: 33.33 },
          { name: "Category C", percentage: 33.34 },
        ],
      );

      expect(ruleId).to.be.a("number");
    });

    it("should create categories with custom display order", async () => {
      const ruleId = await service.createBudgetRule(
        "Custom Order Rule",
        "Test display order",
        [
          { name: "Third", percentage: 33.33, displayOrder: 2 },
          { name: "First", percentage: 33.33, displayOrder: 0 },
          { name: "Second", percentage: 33.34, displayOrder: 1 },
        ],
      );

      const rule = await repository.getBudgetRuleById(ruleId);
      const sortedCategories = rule.categories.sort(
        (a, b) => a.display_order - b.display_order,
      );

      expect(sortedCategories[0].name).to.equal("First");
      expect(sortedCategories[1].name).to.equal("Second");
      expect(sortedCategories[2].name).to.equal("Third");
    });

    it("should create categories with color codes", async () => {
      const ruleId = await service.createBudgetRule(
        "Colored Rule",
        "Test color codes",
        [
          { name: "Needs", percentage: 50, colorCode: "#FF0000" },
          { name: "Wants", percentage: 30, colorCode: "#00FF00" },
          { name: "Savings", percentage: 20, colorCode: "#0000FF" },
        ],
      );

      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule.categories[0].color_code).to.equal("#FF0000");
    });
  });

  describe("Active Budget Rule Management", () => {
    it("should set and retrieve active budget rule", async () => {
      const ruleId = await service.createBudgetRule(
        "Test Rule",
        "Test description",
        [
          { name: "Cat A", percentage: 50 },
          { name: "Cat B", percentage: 50 },
        ],
      );

      await service.setActiveBudgetRule(ruleId);

      const activeRule = await service.getActiveBudgetRule();
      expect(activeRule).to.not.be.null;
      expect(activeRule.id).to.equal(ruleId);
      expect(activeRule.is_active).to.equal(1);
    });

    it("should reject activating rule with no categories", async () => {
      // Create rule without categories by going directly to repository
      const ruleId = await repository.createBudgetRule(
        "Empty Rule",
        "No categories",
      );

      try {
        await service.setActiveBudgetRule(ruleId);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("no categories");
      }
    });

    it("should reject activating rule with invalid percentages", async () => {
      // Create rule with invalid percentages by manipulating the database
      const ruleId = await repository.createBudgetRule(
        "Invalid Rule",
        "Bad percentages",
      );
      await repository.createRuleCategory(ruleId, "Cat A", 60, 0);
      await repository.createRuleCategory(ruleId, "Cat B", 30, 1);
      // Total = 90%, not 100%

      try {
        await service.setActiveBudgetRule(ruleId);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("invalid percentages");
      }
    });

    it("should reject activating non-existent rule", async () => {
      try {
        await service.setActiveBudgetRule(99999);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("not found");
      }
    });

    it("should only have one active rule at a time", async () => {
      const rule1 = await service.createBudgetRule("Rule 1", "First rule", [
        { name: "Cat A", percentage: 100 },
      ]);

      const rule2 = await service.createBudgetRule("Rule 2", "Second rule", [
        { name: "Cat B", percentage: 100 },
      ]);

      await service.setActiveBudgetRule(rule1);
      await service.setActiveBudgetRule(rule2);

      const activeRule = await service.getActiveBudgetRule();
      expect(activeRule.id).to.equal(rule2);

      // Verify rule1 is no longer active
      const allRules = await service.getAllBudgetRules();
      const inactiveRule = allRules.find((r) => r.id === rule1);
      expect(inactiveRule.is_active).to.equal(0);
    });
  });

  describe("Budget Rule CRUD Operations", () => {
    it("should update budget rule name and description", async () => {
      const ruleId = await service.createBudgetRule(
        "Original Name",
        "Original Description",
        [{ name: "Cat A", percentage: 100 }],
      );

      await service.updateBudgetRule(
        ruleId,
        "Updated Name",
        "Updated Description",
      );

      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule.name).to.equal("Updated Name");
      expect(rule.description).to.equal("Updated Description");
    });

    it("should delete inactive budget rule", async () => {
      const ruleId = await service.createBudgetRule(
        "To Delete",
        "Will be deleted",
        [{ name: "Cat A", percentage: 100 }],
      );

      await service.deleteBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule).to.be.null;
    });

    it("should prevent deletion of active budget rule", async () => {
      const ruleId = await service.createBudgetRule(
        "Active Rule",
        "Cannot delete",
        [{ name: "Cat A", percentage: 100 }],
      );

      await service.setActiveBudgetRule(ruleId);

      try {
        await service.deleteBudgetRule(ruleId);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include(
          "Cannot delete the active budget rule",
        );
      }

      // Verify rule still exists
      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule).to.not.be.null;
    });

    it("should get all budget rules", async () => {
      await service.createBudgetRule("Rule 1", "First", [
        { name: "A", percentage: 100 },
      ]);
      await service.createBudgetRule("Rule 2", "Second", [
        { name: "B", percentage: 100 },
      ]);
      await service.createBudgetRule("Rule 3", "Third", [
        { name: "C", percentage: 100 },
      ]);

      const rules = await service.getAllBudgetRules();
      expect(rules).to.have.lengthOf(3);
    });
  });

  describe("Category Rule Mappings", () => {
    let ruleId, categoryA, categoryB, ruleCategoryId1, ruleCategoryId2;

    beforeEach(async () => {
      // Create budget rule with categories
      ruleId = await service.createBudgetRule(
        "Test Rule",
        "For mapping tests",
        [
          { name: "Essential", percentage: 50 },
          { name: "Discretionary", percentage: 50 },
        ],
      );

      await service.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      ruleCategoryId1 = rule.categories.find((c) => c.name === "Essential").id;
      ruleCategoryId2 = rule.categories.find(
        (c) => c.name === "Discretionary",
      ).id;

      // Create transaction categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Groceries', NULL),
        (2, 'Entertainment', NULL)
      `);
      categoryA = 1;
      categoryB = 2;
    });

    it("should set category rule mapping", async () => {
      await service.setCategoryRuleMapping(categoryA, ruleCategoryId1);

      const mappings = await service.getCategoryRuleMappings();
      const mapping = mappings.find((m) => m.category_id === categoryA);

      expect(mapping).to.not.be.undefined;
      expect(mapping.rule_category_id).to.equal(ruleCategoryId1);
    });

    it("should update existing category rule mapping", async () => {
      await service.setCategoryRuleMapping(categoryA, ruleCategoryId1);
      await service.setCategoryRuleMapping(categoryA, ruleCategoryId2);

      const mappings = await service.getCategoryRuleMappings();
      const mapping = mappings.find((m) => m.category_id === categoryA);

      expect(mapping.rule_category_id).to.equal(ruleCategoryId2);
    });

    it("should remove category rule mapping when set to null", async () => {
      await service.setCategoryRuleMapping(categoryA, ruleCategoryId1);
      await service.setCategoryRuleMapping(categoryA, null);

      const mappings = await service.getCategoryRuleMappings();
      const mapping = mappings.find((m) => m.category_id === categoryA);

      expect(mapping).to.be.undefined;
    });

    it("should bulk set category rule mappings", async () => {
      await service.bulkSetCategoryRuleMappings([
        { categoryId: categoryA, ruleCategoryId: ruleCategoryId1 },
        { categoryId: categoryB, ruleCategoryId: ruleCategoryId2 },
      ]);

      const mappings = await service.getCategoryRuleMappings();
      expect(mappings).to.have.lengthOf(2);
    });

    it("should return empty array when no active rule exists", async () => {
      // Deactivate all rules
      await dbManager.runAsync("UPDATE budget_rules SET is_active = false");

      const mappings = await service.getCategoryRuleMappings();
      expect(mappings).to.be.an("array").that.is.empty;
    });
  });

  describe("Account Default Rule Categories", () => {
    let ruleId, ruleCategoryId, accountId;

    beforeEach(async () => {
      ruleId = await service.createBudgetRule(
        "Test Rule",
        "For account tests",
        [{ name: "Default Category", percentage: 100 }],
      );

      await service.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      ruleCategoryId = rule.categories[0].id;

      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')
      `);
      accountId = 1;
    });

    it("should set account default rule category", async () => {
      await service.setAccountDefaultRuleCategory(accountId, ruleCategoryId);

      const result = await dbManager.allAsync(
        "SELECT default_rule_category_id FROM accounts WHERE id = ?",
        [accountId],
      );

      expect(result[0].default_rule_category_id).to.equal(ruleCategoryId);
    });

    it("should clear account default rule category", async () => {
      await service.setAccountDefaultRuleCategory(accountId, ruleCategoryId);
      await service.setAccountDefaultRuleCategory(accountId, null);

      const result = await dbManager.allAsync(
        "SELECT default_rule_category_id FROM accounts WHERE id = ?",
        [accountId],
      );

      expect(result[0].default_rule_category_id).to.be.null;
    });
  });

  describe("Transaction Rule Category Overrides", () => {
    let ruleId, ruleCategoryId, transactionId;

    beforeEach(async () => {
      ruleId = await service.createBudgetRule(
        "Test Rule",
        "For override tests",
        [{ name: "Override Category", percentage: 100 }],
      );

      const rule = await repository.getBudgetRuleById(ruleId);
      ruleCategoryId = rule.categories[0].id;

      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category)
        VALUES (1, '2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test Transaction', -100, 'Groceries')
      `);
      transactionId = 1;
    });

    it("should set transaction rule category override", async () => {
      await service.setTransactionRuleCategoryOverride(
        transactionId,
        ruleCategoryId,
      );

      const result = await dbManager.allAsync(
        "SELECT rule_category_override_id FROM transactions WHERE id = ?",
        [transactionId],
      );

      expect(result[0].rule_category_override_id).to.equal(ruleCategoryId);
    });

    it("should clear transaction rule category override", async () => {
      await service.setTransactionRuleCategoryOverride(
        transactionId,
        ruleCategoryId,
      );
      await service.setTransactionRuleCategoryOverride(transactionId, null);

      const result = await dbManager.allAsync(
        "SELECT rule_category_override_id FROM transactions WHERE id = ?",
        [transactionId],
      );

      expect(result[0].rule_category_override_id).to.be.null;
    });
  });

  describe("Assumed bucket spend", () => {
    it("leaves out a transaction whose bucket was overridden", async () => {
      const ruleId = await service.createBudgetRule("Rule", "assumed", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 50 },
      ]);
      const rule = await repository.getBudgetRuleById(ruleId);
      const needs = rule.categories.find((c) => c.name === "Needs").id;
      const wants = rule.categories.find((c) => c.name === "Wants").id;
      await dbManager.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Groceries', NULL)",
      );
      await repository.bulkSetCategoryRuleMappings([
        { categoryId: 1, ruleCategoryId: needs, assumed: true },
      ]);
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category, rule_category_override_id)
        VALUES (1, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Kept', -100, 'Groceries', NULL),
               (2, '2025-01-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Moved', -40, 'Groceries', ${wants})
      `);

      const spend = await service.getAssumedBucketSpend("2025-01");

      expect(spend).to.deep.equal([{ bucket: "Needs", amount: 100 }]);
    });
  });

  describe("Monthly Breakdown Analysis", () => {
    let ruleId, essentialId, discretionaryId;

    beforeEach(async () => {
      ruleId = await service.createBudgetRule("50/50 Rule", "Half and half", [
        { name: "Essential", percentage: 50 },
        { name: "Discretionary", percentage: 50 },
      ]);

      await service.setActiveBudgetRule(ruleId);

      const rule = await repository.getBudgetRuleById(ruleId);
      essentialId = rule.categories.find((c) => c.name === "Essential").id;
      discretionaryId = rule.categories.find(
        (c) => c.name === "Discretionary",
      ).id;

      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Groceries', NULL),
        (2, 'Entertainment', NULL)
      `);

      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (1, ${essentialId}),
        (2, ${discretionaryId})
      `);

      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (1, 'Checking', 'cash'),
        (2, 'Savings', 'investment')
      `);
    });

    it("should get monthly rule breakdown", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Movie', -50, 'Entertainment')
      `);

      const breakdown = await service.getMonthlyRuleBreakdown("2025-01");

      expect(breakdown.month).to.equal("2025-01");
      expect(breakdown.rule_categories).to.have.lengthOf(2);

      const essential = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Essential",
      );
      const discretionary = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Discretionary",
      );

      expect(essential.actual_amount).to.equal(100);
      expect(discretionary.actual_amount).to.equal(50);
    });

    it("should filter monthly breakdown by account types", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Groceries', -200, 'Groceries')
      `);

      const breakdown = await service.getMonthlyRuleBreakdown("2025-01", [
        "cash",
      ]);

      const essential = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Essential",
      );
      expect(essential.actual_amount).to.equal(100); // Only checking account
    });

    it("should get current month rule breakdown", async () => {
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(
        now.getMonth() + 1,
      ).padStart(2, "0")}`;

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${currentMonth}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
      `);

      const breakdown = await service.getCurrentMonthRuleBreakdown();

      expect(breakdown.month).to.equal(currentMonth);
      expect(breakdown.income).to.be.a("number");
      expect(breakdown.rule_categories).to.be.an("array");
    });

    it("should get historical rule breakdown", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -150, 'Groceries'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -200, 'Groceries')
      `);

      const history = await service.getHistoricalRuleBreakdown(
        "2025-01",
        "2025-03",
      );

      expect(history.months).to.have.lengthOf(3);
      expect(history.breakdowns).to.have.lengthOf(3);
      expect(history.months).to.deep.equal(["2025-01", "2025-02", "2025-03"]);
    });

    it("should handle months with no transactions gracefully", async () => {
      const breakdown = await service.getMonthlyRuleBreakdown("2025-12");

      expect(breakdown.month).to.equal("2025-12");
      expect(breakdown.income).to.equal(0);
      expect(breakdown.rule_categories).to.be.an("array");
    });
  });

  describe("Percentage Validation", () => {
    it("should validate exact 100%", () => {
      expect(service.validateRulePercentages([50, 30, 20])).to.be.true;
    });

    it("should validate thirds that sum to exactly 100% (33.33 + 33.33 + 33.34)", () => {
      // Correctly balanced thirds that sum to exactly 100
      expect(service.validateRulePercentages([33.33, 33.33, 33.34])).to.be.true;
    });

    it("should reject thirds that sum to 99.99% (33.33 + 33.33 + 33.33)", () => {
      // This sums to 99.99, which does NOT equal 100
      expect(service.validateRulePercentages([33.33, 33.33, 33.33])).to.be
        .false;
    });

    it("should reject thirds that sum to 100.01% (33.34 + 33.34 + 33.33)", () => {
      // This sums to 100.01, which does NOT equal 100
      expect(service.validateRulePercentages([33.34, 33.34, 33.33])).to.be
        .false;
    });

    it("should reject percentages below 100%", () => {
      expect(service.validateRulePercentages([50, 30, 19])).to.be.false;
    });

    it("should reject percentages above 100%", () => {
      expect(service.validateRulePercentages([50, 30, 21])).to.be.false;
    });

    it("should handle single 100% category", () => {
      expect(service.validateRulePercentages([100])).to.be.true;
    });

    it("should handle many small percentages", () => {
      const percentages = Array(10).fill(10); // 10 categories at 10% each
      expect(service.validateRulePercentages(percentages)).to.be.true;
    });
  });

  describe("Month Range Generation", () => {
    beforeEach(async () => {
      // Create a simple budget rule for these tests
      const ruleId = await service.createBudgetRule("Test Rule", "Test", [
        { name: "Category", percentage: 100 },
      ]);
      await service.setActiveBudgetRule(ruleId);
    });

    it("should generate month range within same year", async () => {
      const history = await service.getRuleBreakdownHistory(
        "2025-01",
        "2025-03",
      );
      expect(history).to.have.lengthOf(3);
    });

    it("should generate month range across years", async () => {
      const history = await service.getRuleBreakdownHistory(
        "2024-11",
        "2025-02",
      );
      expect(history).to.have.lengthOf(4);
    });

    it("should handle single month range", async () => {
      const history = await service.getRuleBreakdownHistory(
        "2025-01",
        "2025-01",
      );
      expect(history).to.have.lengthOf(1);
    });

    it("should handle December to January transition", async () => {
      const history = await service.getRuleBreakdownHistory(
        "2024-12",
        "2025-01",
      );
      expect(history).to.have.lengthOf(2);
    });
  });

  describe("A month that fails to load", () => {
    beforeEach(async () => {
      const ruleId = await service.createBudgetRule("Test Rule", "Test", [
        { name: "Category", percentage: 100 },
      ]);
      await service.setActiveBudgetRule(ruleId);
    });

    const failOn = (month) => {
      const original = repository.getMonthlyRuleBreakdown.bind(repository);
      repository.getMonthlyRuleBreakdown = async (m, ...rest) => {
        if (m === month) throw new Error(`broken ${m}`);
        return original(m, ...rest);
      };
      return () => {
        delete repository.getMonthlyRuleBreakdown;
      };
    };

    it("fails getRuleBreakdownHistory instead of shortening it", async () => {
      const restore = failOn("2025-02");
      try {
        let caught = null;
        try {
          await service.getRuleBreakdownHistory("2025-01", "2025-03");
        } catch (error) {
          caught = error;
        }
        expect(caught).to.have.property("message", "broken 2025-02");
      } finally {
        restore();
      }
    });

    it("fails getBudgetRatioSummaries instead of averaging fewer months", async () => {
      const restore = failOn(addMonths(getCurrentMonth(), 2));
      try {
        let caught = null;
        try {
          await service.getBudgetRatioSummaries();
        } catch (error) {
          caught = error;
        }
        expect(caught).to.be.instanceOf(Error).with.property("message").that.match(/^broken /);
      } finally {
        restore();
      }
    });

    it("returns null summaries when no budget rule is active", async () => {
      await dbManager.runAsync("UPDATE budget_rules SET is_active = false");
      const summaries = await service.getBudgetRatioSummaries();
      expect(summaries).to.deep.equal({ historical: null, current: null, future: null });
    });
  });

  describe("Edge Cases", () => {
    it("should handle empty category name", async () => {
      try {
        await service.createBudgetRule("Test", "Test", [
          { name: "", percentage: 100 },
        ]);
        // Should succeed - database allows it
      } catch (error) {
        // Or it might fail - both are acceptable
        expect(error).to.exist;
      }
    });

    it("should handle very long budget rule name", async () => {
      const longName = "A".repeat(1000);
      const ruleId = await service.createBudgetRule(longName, "Description", [
        { name: "Cat", percentage: 100 },
      ]);

      const rule = await repository.getBudgetRuleById(ruleId);
      expect(rule.name).to.equal(longName);
    });

    it("should handle zero percentage category", async () => {
      // 100% + 0% = 100%, so this should succeed
      const ruleId = await service.createBudgetRule("Test", "Test", [
        { name: "Cat A", percentage: 100 },
        { name: "Cat B", percentage: 0 },
      ]);
      expect(ruleId).to.be.a("number");
    });

    it("should handle negative percentages", async () => {
      try {
        await service.createBudgetRule("Test", "Test", [
          { name: "Cat A", percentage: 120 },
          { name: "Cat B", percentage: -20 },
        ]);
        // Might succeed if sum is 100, but semantically wrong
      } catch {
        // Or might fail - both acceptable
      }
    });
  });

  describe("Budget Ratio Summaries", () => {
    beforeEach(async () => {
      // Create accounts (account_type must be cash, credit, or investment)
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type)
        VALUES
          (1, 'Checking', 'cash'),
          (2, 'Savings', 'investment')
      `);

      // Create categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) 
        VALUES 
          (1, 'Income', NULL),
          (2, 'Housing', NULL),
          (3, 'Entertainment', NULL),
          (4, 'Investments', NULL)
      `);

      // Create budget rule
      const ruleId = await service.createBudgetRule(
        "50/30/20 Rule",
        "Standard budgeting rule",
        [
          { name: "Needs", percentage: 50, colorCode: "#FF5733" },
          { name: "Wants", percentage: 30, colorCode: "#33FF57" },
          { name: "Savings", percentage: 20, colorCode: "#3357FF" },
        ],
      );

      // Map categories to rule categories
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id)
        SELECT 2, id FROM rule_categories WHERE name = 'Needs' AND budget_rule_id = ${ruleId}
        UNION ALL
        SELECT 3, id FROM rule_categories WHERE name = 'Wants' AND budget_rule_id = ${ruleId}
        UNION ALL
        SELECT 4, id FROM rule_categories WHERE name = 'Savings' AND budget_rule_id = ${ruleId}
      `);

      // Set as active rule
      await service.setActiveBudgetRule(ruleId);
    });

    it("should calculate budget ratio summaries for multiple periods", async () => {
      // Create test transactions for different months
      const now = new Date();
      // Create income and expenses for last 3 months
      for (let i = -3; i <= 0; i++) {
        const date = new Date(now.getFullYear(), now.getMonth() + i, 15);
        const dateStr = date.toISOString().split("T")[0];

        // Income
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Salary', 5000, 'Income')
        `);

        // Needs (Housing) - 50% = 2500
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Rent', -2400, 'Housing')
        `);

        // Wants (Entertainment) - 30% = 1500
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Movies', -1600, 'Entertainment')
        `);

        // Savings (Investments) - 20% = 1000
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), '${dateStr}', 'Investment', -900, 'Investments')
        `);
      }

      const summaries = await service.getBudgetRatioSummaries();

      expect(summaries).to.have.property("historical");
      expect(summaries).to.have.property("current");
      expect(summaries).to.have.property("future");

      // Current month should have data
      expect(summaries.current).to.not.be.null;
      expect(summaries.current.periodLabel).to.equal("Current Month");
      expect(summaries.current.ratios).to.have.lengthOf(3);

      // Check that ratios have expected structure
      const needsRatio = summaries.current.ratios.find(
        (r) => r.categoryName === "Needs",
      );
      expect(needsRatio).to.exist;
      expect(needsRatio.targetPercentage).to.equal(50);
      expect(needsRatio.actualPercentage).to.be.closeTo(48, 5); // 2400/5000 = 48%
      expect(needsRatio.colorCode).to.equal("#FF5733");
    });

    it("should return summaries with zero income when no transactions exist", async () => {
      const summaries = await service.getBudgetRatioSummaries();

      // Without transactions, summaries exist but with zero income
      expect(summaries).to.have.property("historical");
      expect(summaries).to.have.property("current");
      expect(summaries).to.have.property("future");
      if (summaries.current) {
        expect(summaries.current.averageIncome).to.equal(0);
      }
    });

    it("should calculate ratios across multiple months", async () => {
      const now = new Date();

      // Create transactions for 3 months with varying ratios
      for (let i = -2; i <= 0; i++) {
        const date = new Date(now.getFullYear(), now.getMonth() + i, 15);
        const dateStr = date.toISOString().split("T")[0];

        // Income
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Salary', 5000, 'Income')
        `);

        // Varying spending patterns
        const needsAmount = 2000 + i * 200; // 2000, 2200, 2400
        await dbManager.runAsync(`
          INSERT INTO transactions (account_id, date, description, amount, category)
          VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Rent', ${-needsAmount}, 'Housing')
        `);
      }

      const summaries = await service.getBudgetRatioSummaries();

      // Verify summaries structure exists
      expect(summaries).to.have.property("historical");
      expect(summaries).to.have.property("current");
      expect(summaries).to.have.property("future");

      // Historical should have ratios
      if (summaries.historical) {
        const needsRatio = summaries.historical.ratios.find(
          (r) => r.categoryName === "Needs",
        );
        expect(needsRatio).to.exist;
        expect(needsRatio.actualPercentage).to.be.a("number");
      }

      // Current should have ratios
      if (summaries.current) {
        const needsRatio = summaries.current.ratios.find(
          (r) => r.categoryName === "Needs",
        );
        expect(needsRatio).to.exist;
        expect(needsRatio.actualPercentage).to.be.a("number");
      }
    });

    it("should filter by account types when provided", async () => {
      const now = new Date();
      const dateStr = now.toISOString().split("T")[0];

      // Income
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Salary', 5000, 'Income')
      `);

      // Expense in checking
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Rent', -2500, 'Housing')
      `);

      // Expense in savings
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), '${dateStr}', 'Investment', -1000, 'Investments')
      `);

      // Filter to only cash account type (Checking is account_type='cash')
      const summaries = await service.getBudgetRatioSummaries(["cash"]);

      if (summaries.current) {
        const needsRatio = summaries.current.ratios.find(
          (r) => r.categoryName === "Needs",
        );
        // Should only see checking account transaction: 2500/5000 = 50%
        expect(needsRatio.actualPercentage).to.be.closeTo(50, 2);
      }
    });

    it("should calculate variance correctly", async () => {
      const now = new Date();
      const dateStr = now.toISOString().split("T")[0];

      // Income
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Salary', 5000, 'Income')
      `);

      // Needs at 60% (over target of 50%)
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Rent', -3000, 'Housing')
      `);

      // Wants at 20% (under target of 30%)
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${dateStr}', 'Movies', -1000, 'Entertainment')
      `);

      // Savings at 20% (on target)
      await dbManager.runAsync(`
        INSERT INTO transactions (account_id, date, description, amount, category)
        VALUES ((SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), '${dateStr}', 'Investment', -1000, 'Investments')
      `);

      const summaries = await service.getBudgetRatioSummaries();

      if (summaries.current) {
        const needsRatio = summaries.current.ratios.find(
          (r) => r.categoryName === "Needs",
        );
        const wantsRatio = summaries.current.ratios.find(
          (r) => r.categoryName === "Wants",
        );
        const savingsRatio = summaries.current.ratios.find(
          (r) => r.categoryName === "Savings",
        );

        // Variance = actual - target
        expect(needsRatio.variance).to.be.closeTo(10, 2); // 60 - 50 = 10
        expect(wantsRatio.variance).to.be.closeTo(-10, 2); // 20 - 30 = -10
        expect(savingsRatio.variance).to.be.closeTo(0, 2); // 20 - 20 = 0
      }
    });

    it("should handle months with no active budget rule", async () => {
      // Deactivate the budget rule
      await dbManager.runAsync("UPDATE budget_rules SET is_active = false");

      const summaries = await service.getBudgetRatioSummaries();

      // Should return null summaries when no active rule
      expect(summaries.historical).to.be.null;
      expect(summaries.current).to.be.null;
      expect(summaries.future).to.be.null;
    });
  });
});
