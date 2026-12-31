const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository.js");
const {
  CategoryRepository,
} = require("../dist/repositories/CategoryRepository.js");
const {
  BudgetRuleRepository,
} = require("../dist/repositories/BudgetRuleRepository.js");
const { CategoryService } = require("../dist/services/CategoryService.js");

/**
 * Helper function to refresh effective_category_mappings cache
 * This is needed after creating/updating category_rule_mappings
 */
async function refreshCategoryMappingCache(dbManager, categoryIds) {
  const ids = Array.isArray(categoryIds) ? categoryIds : [categoryIds];
  if (ids.length === 0) return;

  // Find all descendant categories that need to be refreshed too
  const placeholders = ids.map(() => "?").join(",");
  const descendantResult = await dbManager.allAsync(
    `WITH RECURSIVE category_tree AS (
      SELECT id, parent_id FROM categories WHERE id IN (${placeholders})
      UNION ALL
      SELECT c.id, c.parent_id FROM categories c
      INNER JOIN category_tree ct ON c.parent_id = ct.id
    )
    SELECT id FROM category_tree`,
    ids,
  );

  const allCategoryIds = descendantResult.map((r) => r.id);
  if (allCategoryIds.length === 0) return;

  const allPlaceholders = allCategoryIds.map(() => "?").join(",");

  // Delete existing mappings for these categories
  await dbManager.runAsync(
    `DELETE FROM effective_category_mappings WHERE original_category_id IN (${allPlaceholders})`,
    allCategoryIds,
  );

  // Rebuild mappings for affected categories
  await dbManager.runAsync(
    `INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id)
    WITH RECURSIVE effective_mappings AS (
      SELECT
        c.id as original_category_id,
        c.id as category_id,
        c.parent_id,
        crm.rule_category_id as mapped_rule_id,
        0 as depth
      FROM categories c
      LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id
      WHERE c.id IN (${allPlaceholders})

      UNION ALL

      SELECT
        em.original_category_id,
        p.id as category_id,
        p.parent_id,
        COALESCE(em.mapped_rule_id, crm.rule_category_id) as mapped_rule_id,
        em.depth + 1
      FROM effective_mappings em
      INNER JOIN categories p ON em.parent_id = p.id
      LEFT JOIN category_rule_mappings crm ON p.id = crm.category_id
      WHERE em.mapped_rule_id IS NULL
    )
    SELECT
      original_category_id,
      MIN(mapped_rule_id) as mapped_rule_category_id
    FROM effective_mappings
    WHERE mapped_rule_id IS NOT NULL
    GROUP BY original_category_id`,
    allCategoryIds,
  );
}

describe("TransactionRepository - Category and Budget Rule Filtering", () => {
  let db;
  let repo;
  let categoryService;

  before(async () => {
    // Close Electron app first to release the production database
    console.log("Please close the Electron app before running tests.");

    // Unique per process too: workers starting in the same millisecond would otherwise share one file.
    const testDbPath = `test/data/test-transaction-repo-${Date.now()}-${process.pid}.sqlite`;
    db = DatabaseManager.getTestInstance(testDbPath);
    repo = new TransactionRepository(db);
    const categoryRepo = new CategoryRepository(db);
    const budgetRuleRepo = new BudgetRuleRepository(db);
    categoryService = new CategoryService(categoryRepo, budgetRuleRepo);

    // Wait for database to initialize
    await db.waitUntilReady();
  });

  after(async () => {
    await repo.cleanup();
  });

  beforeEach(async () => {
    // Clear all data before each test
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM categories");
    await db.runAsync("DELETE FROM category_rule_mappings");
    await db.runAsync("DELETE FROM effective_category_mappings");
    await db.runAsync("DELETE FROM rule_categories");
    await db.runAsync("DELETE FROM budget_rules");
    await db.runAsync("DELETE FROM accounts");
  });

  describe("Category filter with ILIKE pattern matching", () => {
    beforeEach(async () => {
      // Create test categories directly in the test database
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Expense", null, 0],
      );

      // Get the Expense category ID
      const expenseCat = await db.allAsync(
        "SELECT id FROM categories WHERE name = ?",
        ["Expense"],
      );
      if (!expenseCat || expenseCat.length === 0) {
        throw new Error("Failed to create Expense category");
      }
      const expenseId = expenseCat[0].id;

      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Credit Card Payments", expenseId, 0],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Online Services Expenses", expenseId, 1],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Other Expenses", expenseId, 2],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Income", null, 1],
      );

      // Create test account
      await db.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Test Account", "cash"],
      );

      // Insert test transactions
      await repo.insertTransactions([
        {
          date: "2025-01-15",
          account: "Test Account",
          description: "Credit Card Payment",
          amount: -100,
          category: "Credit Card Payments",
        },
        {
          date: "2025-01-16",
          account: "Test Account",
          description: "Netflix",
          amount: -15,
          category: "Online Services Expenses",
        },
        {
          date: "2025-01-17",
          account: "Test Account",
          description: "Random stuff",
          amount: -40,
          category: "Other Expenses",
        },
        {
          date: "2025-01-18",
          account: "Test Account",
          description: "Salary",
          amount: 2000,
          category: "Income",
        },
      ]);
    });

    it("should find all transactions with category containing 'Expense'", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "Expense",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(3);
      expect(transactions.map((t) => t.category)).to.include.members([
        "Credit Card Payments",
        "Online Services Expenses",
        "Other Expenses",
      ]);
    });

    it("should find transactions with exact category match", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "Online Services Expenses",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].description).to.equal("Netflix");
    });

    it("should return correct count for category filter", async () => {
      const count = await repo.getTransactionCount({
        category: "Expense",
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        accountType: ["cash"],
      });

      expect(count).to.equal(3);
    });
  });

  describe("Uncategorized budget rule filter", () => {
    beforeEach(async () => {
      // Create test categories directly in the test database
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Expense", null, 0],
      );

      // Get the Expense category ID
      const expenseCat = await db.allAsync(
        "SELECT id FROM categories WHERE name = ?",
        ["Expense"],
      );
      if (!expenseCat || expenseCat.length === 0) {
        throw new Error("Failed to create Expense category");
      }
      const expenseId = expenseCat[0].id;

      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Food", expenseId, 0],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Transport", expenseId, 1],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Other", expenseId, 2],
      );

      // Create budget rule categories
      await db.runAsync(
        "INSERT INTO budget_rules (name, is_active) VALUES (?, ?)",
        ["Test Rule", 1],
      );
      const ruleResult = await db.allAsync(
        "SELECT id FROM budget_rules WHERE name = ?",
        ["Test Rule"],
      );
      const ruleId = ruleResult[0].id;

      await db.runAsync(
        "INSERT INTO rule_categories (budget_rule_id, name, color_code, percentage) VALUES (?, ?, ?, ?)",
        [ruleId, "Needs", "#FF0000", 50],
      );
      const needsCatResult = await db.allAsync(
        "SELECT id FROM rule_categories WHERE name = ?",
        ["Needs"],
      );
      const needsId = needsCatResult[0].id;

      // Map "Food" category to "Needs" budget rule
      const foodCatResult = await db.allAsync(
        "SELECT id FROM categories WHERE name = ?",
        ["Food"],
      );
      const foodId = foodCatResult[0].id;

      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?)",
        [foodId, needsId],
      );

      // Refresh the effective_category_mappings cache for the mapped category
      await refreshCategoryMappingCache(db, [foodId]);

      // Create test account
      await db.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Test Account", "cash"],
      );

      // Insert test transactions
      await repo.insertTransactions([
        {
          date: "2025-01-15",
          account: "Test Account",
          description: "Groceries",
          amount: -50,
          category: "Food", // Has budget rule mapping
        },
        {
          date: "2025-01-16",
          account: "Test Account",
          description: "Bus ticket",
          amount: -5,
          category: "Uncategorized", // No category
        },
        {
          date: "2025-01-17",
          account: "Test Account",
          description: "Random stuff",
          amount: -40,
          category: "Uncategorized", // No category
        },
      ]);
    });

    it("should find transactions with no category", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          ruleCategory: "__uncategorized__",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(2);
      expect(transactions.map((t) => t.category)).to.deep.equal([
        "Uncategorized",
        "Uncategorized",
      ]);
    });

    it("should return correct count for uncategorized filter", async () => {
      const count = await repo.getTransactionCount({
        ruleCategory: "__uncategorized__",
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        accountType: ["cash"],
      });

      expect(count).to.equal(2);
    });
  });

  describe("Combined category + uncategorized budget rule filter", () => {
    beforeEach(async () => {
      // Create test categories directly in the test database
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Expense", null, 0],
      );

      // Get the Expense category ID
      const expenseCat = await db.allAsync(
        "SELECT id FROM categories WHERE name = ?",
        ["Expense"],
      );
      if (!expenseCat || expenseCat.length === 0) {
        throw new Error("Failed to create Expense category");
      }
      const expenseId = expenseCat[0].id;

      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Credit Card Payments", expenseId, 0],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Online Services Expenses", expenseId, 1],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Other Expenses", expenseId, 2],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Food Expenses", expenseId, 3],
      );
      await db.runAsync(
        "INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)",
        ["Uncategorized", expenseId, 4],
      );

      // Create budget rule categories
      await db.runAsync(
        "INSERT INTO budget_rules (name, is_active) VALUES (?, ?)",
        ["Test Rule", 1],
      );
      const ruleResult = await db.allAsync(
        "SELECT id FROM budget_rules WHERE name = ?",
        ["Test Rule"],
      );
      const ruleId = ruleResult[0].id;

      await db.runAsync(
        "INSERT INTO rule_categories (budget_rule_id, name, color_code, percentage) VALUES (?, ?, ?, ?)",
        [ruleId, "Needs", "#FF0000", 50],
      );
      const needsCatResult = await db.allAsync(
        "SELECT id FROM rule_categories WHERE name = ?",
        ["Needs"],
      );
      const needsId = needsCatResult[0].id;

      // Map "Food Expenses" to "Needs" budget rule
      const foodCatResult = await db.allAsync(
        "SELECT id FROM categories WHERE name = ?",
        ["Food Expenses"],
      );
      const foodId = foodCatResult[0].id;

      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?)",
        [foodId, needsId],
      );

      // Refresh the effective_category_mappings cache for the mapped category
      await refreshCategoryMappingCache(db, [foodId]);

      // Create test account
      await db.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Test Account", "cash"],
      );

      // Insert test transactions
      await repo.insertTransactions([
        {
          date: "2025-01-15",
          account: "Test Account",
          description: "Credit Card Payment",
          amount: -100,
          category: "Credit Card Payments", // No budget rule
        },
        {
          date: "2025-01-16",
          account: "Test Account",
          description: "Netflix",
          amount: -15,
          category: "Online Services Expenses", // No budget rule
        },
        {
          date: "2025-01-17",
          account: "Test Account",
          description: "Random stuff",
          amount: -40,
          category: "Other Expenses", // No budget rule
        },
        {
          date: "2025-01-18",
          account: "Test Account",
          description: "Groceries",
          amount: -50,
          category: "Food Expenses", // HAS budget rule
        },
        {
          date: "2025-01-19",
          account: "Test Account",
          description: "Unfiled",
          amount: -9,
          category: "Uncategorized", // No category
        },
      ]);
    });

    it("should find expense transactions with no category, not those under a category without a bucket (#893)", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "Expense",
          ruleCategory: "__uncategorized__",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions.map((t) => t.description)).to.deep.equal(["Unfiled"]);
    });

    it("should return correct count for combined filter", async () => {
      const count = await repo.getTransactionCount({
        category: "Expense",
        ruleCategory: "__uncategorized__",
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        accountType: ["cash"],
      });

      expect(count).to.equal(1);
    });

    it("should not match a category that only contains the filter string (#791)", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "Credit",
          ruleCategory: "__uncategorized__",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(0);
    });
  });

  describe("Edge cases", () => {
    beforeEach(async () => {
      // Create test categories with similar names
      await categoryService.createCategory("Expense", null, 0);
      await categoryService.createCategory("Expenses Other", 1, 0);

      // Create test account
      await db.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Test Account", "cash"],
      );

      await repo.insertTransactions([
        {
          date: "2025-01-15",
          account: "Test Account",
          description: "Test 1",
          amount: -100,
          category: "Expense",
        },
        {
          date: "2025-01-16",
          account: "Test Account",
          description: "Test 2",
          amount: -50,
          category: "Expenses Other",
        },
      ]);
    });

    it("should match a differently-cased name exactly, without its children", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "expense",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(1);
    });

    it("should not match partial category names", async () => {
      const transactions = await repo.getAllTransactions({
        filters: {
          category: "Other",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: ["cash"],
        },
      });

      expect(transactions).to.have.lengthOf(0);
    });
  });
});
