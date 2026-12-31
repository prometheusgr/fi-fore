const { expect } = require("chai");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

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

/**
 * Tests for TransactionRepository filtering logic
 *
 * These tests focus on the complex filtering mechanisms that have been
 * sources of regressions, particularly:
 * - Category hierarchy filtering
 * - Rule category filtering
 * - Account type filtering
 * - Combined multi-filter scenarios
 */
describe("TransactionRepository - Filtering Logic", () => {
  let repository;
  let dbManager;

  before(async () => {
    // Create test database instance with unique path to avoid conflicts
    const testDbPath = `test/data/test-transaction-filtering-${Date.now()}.sqlite`;
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    repository = new TransactionRepository(dbManager);

    // Wait for database to initialize
    await dbManager.waitUntilReady();

    // Clean up default data that was inserted during initialization, starter
    // categories included (#757), so the fixture below owns every category.
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM effective_category_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM budget_rules WHERE id > 0");

    // Set up test schema with our own data
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Food', NULL),
      (2, 'Groceries', 1),
      (3, 'Restaurants', 1),
      (4, 'Transportation', NULL),
      (5, 'Gas', 4),
      (6, 'Parking', 4),
      (7, 'Utilities', NULL),
      (8, 'Electric', 7),
      (9, 'Water', 7)
    `);

    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'investment'),
      (3, 'Credit Card', 'credit')
    `);

    // Create a budget rule first
    await dbManager.runAsync(`
      INSERT INTO budget_rules (id, name, description, is_active) VALUES
      (1, 'Test Rule', 'Test budget rule for filtering tests', 1)
    `);

    await dbManager.runAsync(`
      INSERT INTO rule_categories (id, budget_rule_id, name, percentage, display_order) VALUES
      (1, 1, 'Essential', 50, 0),
      (2, 1, 'Discretionary', 30, 1),
      (3, 1, 'Savings', 20, 2)
    `);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
  });

  describe("Category Hierarchy Filtering", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -50, 'Restaurants'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas Station', -40, 'Gas'),
        ('2025-01-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Parking Meter', -5, 'Parking'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Electric Bill', -75, 'Electric'),
        ('2025-01-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Water Bill', -30, 'Water')
      `);
    });

    it("should filter by parent category and include all children", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { category: "Food" },
      });

      expect(transactions).to.have.lengthOf(2);
      const categories = transactions.map((t) => t.category).sort();
      expect(categories).to.deep.equal(["Groceries", "Restaurants"]);
    });

    it("should filter by leaf category exactly", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { category: "Groceries" },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].category).to.equal("Groceries");
      expect(transactions[0].amount).to.equal(-100);
    });

    it("should use categoryLeaf for explicit leaf filtering", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { categoryLeaf: ["Groceries", "Gas"] },
      });

      expect(transactions).to.have.lengthOf(2);
      const categories = transactions.map((t) => t.category).sort();
      expect(categories).to.deep.equal(["Gas", "Groceries"]);
    });

    it("should prioritize categoryLeaf over category filter", async () => {
      // categoryLeaf should be used exclusively when both are provided
      const transactions = await repository.getAllTransactions({
        filters: {
          category: "Food", // Would match 2 transactions
          categoryLeaf: ["Gas"], // Should only match 1 transaction
        },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].category).to.equal("Gas");
    });

    it("matches a category not in the database by exact name, never by substring (#791)", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unknown', -10, 'Miscellaneous'),
               ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unknown', -10, 'Gasoline/Fuel')
      `);

      const exact = await repository.getAllTransactions({
        filters: { category: "miscellaneous" },
      });
      const partial = await repository.getAllTransactions({
        filters: { category: "Misc" },
      });
      const prefix = await repository.getAllTransactions({
        filters: { category: "Gas" },
      });

      expect(exact.map((t) => t.category)).to.deep.equal(["Miscellaneous"]);
      expect(partial).to.have.lengthOf(0);
      expect(prefix.map((t) => t.category)).to.deep.equal(["Gas"]);
    });

    it("filters the Uncategorized category to the rows with no category, never a substring (#854)", async () => {
      await dbManager.runAsync(`INSERT INTO categories (id, name, parent_id) VALUES (10, 'Old Groceries', NULL)`);
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1),  -- Groceries -> Essential
        (3, 1),  -- Restaurants -> Essential
        (5, 1),  -- Gas -> Essential
        (6, 1),  -- Parking -> Essential
        (8, 1),  -- Electric -> Essential
        (9, 1),  -- Water -> Essential
        (10, 1)  -- Old Groceries -> Essential
      `);
      await refreshCategoryMappingCache(dbManager, [2, 3, 5, 6, 8, 9, 10]);
      // A filed category whose name merely contains the other's does not come from a substring match.
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'No category', -10, NULL),
               ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Filed lookalike', -10, 'Old Groceries')
      `);

      const rows = await repository.getAllTransactions({
        filters: { category: "__no_category__" },
      });

      expect(rows.map((t) => t.description)).to.deep.equal(["No category"]);
      expect(rows[0].category).to.equal("Uncategorized");
    });

    it("lists only rows with no category, not a row filed under another spelling of a name (#854/#893)", async () => {
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1), -- Groceries -> Essential
        (3, 1), (5, 1), (6, 1), (8, 1), (9, 1)
      `);
      await refreshCategoryMappingCache(dbManager, [2, 3, 5, 6, 8, 9]);
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'No category', -10, NULL),
               ('2025-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Lowercase spelling', -10, 'groceries')
      `);

      const rows = await repository.getAllTransactions({
        filters: { category: "__no_category__" },
      });

      expect(rows.map((t) => t.description)).to.deep.equal(["No category"]);
    });

    it("lists Uncategorized in any case or spacing with the rows with no category, one rule with the totals (#1501)", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-11', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Lowercase', -10, 'uncategorized'),
        ('2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Padded', -10, ' Uncategorized '),
        ('2025-01-13', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blank', -10, '')
      `);

      const rows = await repository.getAllTransactions({
        filters: { category: "__no_category__" },
      });

      expect(rows.map((t) => t.description).sort()).to.deep.equal(["Blank", "Lowercase", "Padded"]);
    });

    it("does not read a category named Uncategorized as the special value (#854)", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-11', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Named category', -10, 'Uncategorized'),
        ('2025-01-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bare row', -10, NULL)
      `);

      const rows = await repository.getAllTransactions({
        filters: { category: "uncategorized" },
      });

      expect(rows.map((t) => t.description)).to.deep.equal(["Named category"]);
    });

    it("shares one uncategorized definition between the category and the budget rule filters (#854)", async () => {
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1), -- Groceries -> Essential
        (3, 1), -- Restaurants -> Essential
        (5, 1), -- Gas -> Essential
        (6, 1), -- Parking -> Essential
        (8, 1), -- Electric -> Essential
        (9, 1)  -- Water -> Essential
      `);
      await refreshCategoryMappingCache(dbManager, [2, 3, 5, 6, 8, 9]);
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Elsewhere', -75, NULL)
      `);

      const byCategory = await repository.getAllTransactions({
        filters: { category: "__no_category__" },
      });
      const byRule = await repository.getAllTransactions({
        filters: { ruleCategory: "__uncategorized__" },
      });

      expect(byCategory.map((t) => t.description)).to.deep.equal(["Elsewhere"]);
      expect(byRule.map((t) => t.description)).to.deep.equal(["Elsewhere"]);
    });

    it("filters the Uncategorized category together with the date and account filters (#854)", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'January checking', -10, NULL),
        ('2025-01-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'January savings', -10, NULL),
        ('2025-02-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'February checking', -10, NULL)
      `);

      const rows = await repository.getAllTransactions({
        filters: {
          category: "__no_category__",
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          account: "Checking",
        },
      });

      expect(rows.map((t) => t.description)).to.deep.equal(["January checking"]);
    });

    it("drops a row from the Uncategorized category once it has a category (#854)", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category)
        VALUES (9001, '2025-01-11', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Edited row', -10, NULL)
      `);

      await dbManager.runAsync(
        "UPDATE transactions SET category = 'Groceries' WHERE id = 9001",
      );

      const rows = await repository.getAllTransactions({
        filters: { category: "__no_category__" },
      });

      expect(rows).to.have.lengthOf(0);
    });

    it("should return correct count for hierarchical categories", async () => {
      const count = await repository.getTransactionCount({
        category: "Transportation",
      });

      expect(count).to.equal(2); // Gas + Parking
    });

    it("should calculate statistics for hierarchical categories", async () => {
      const stats = await repository.getTransactionStatistics({
        category: "Utilities",
      });

      expect(stats.total).to.equal(2); // Electric + Water
      expect(stats.negativeSum).to.equal(-105); // -75 + -30
    });
  });

  describe("Rule Category Filtering", () => {
    beforeEach(async () => {
      // Map categories to rule categories
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1), -- Groceries -> Essential
        (3, 2), -- Restaurants -> Discretionary
        (5, 1)  -- Gas -> Essential
      `);

      // Refresh the effective_category_mappings cache for the affected categories
      await refreshCategoryMappingCache(dbManager, [2, 3, 5]);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -50, 'Restaurants'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas Station', -40, 'Gas'),
        ('2025-01-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Shopping', -75, 'Uncategorized')
      `);
    });

    it("should filter by rule category", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { ruleCategory: "Essential" },
      });

      expect(transactions).to.have.lengthOf(2);
      const categories = transactions.map((t) => t.category).sort();
      expect(categories).to.deep.equal(["Gas", "Groceries"]);
    });

    it("should filter uncategorized transactions", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { ruleCategory: "__uncategorized__" },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].category).to.equal("Uncategorized");
    });

    it("should respect rule category overrides on transactions", async () => {
      // Add a transaction with explicit override
      await dbManager.runAsync(`
        UPDATE transactions
        SET rule_category_override_id = 3
        WHERE description = 'Grocery Store'
      `);

      const transactions = await repository.getAllTransactions({
        filters: { ruleCategory: "Savings" },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].description).to.equal("Grocery Store");
    });

    it("should use account default rule category when no category mapping", async () => {
      // Set default rule category on account
      await dbManager.runAsync(`
        UPDATE accounts
        SET default_rule_category_id = 2
        WHERE name = 'Checking'
      `);

      // Transaction with uncategorized should use account default
      const transactions = await repository.getAllTransactions({
        filters: { ruleCategory: "Discretionary" },
      });

      // Should include Restaurant (mapped) + Uncategorized (account default)
      expect(transactions).to.have.lengthOf(2);
    });

    it("should handle parent category rule mappings correctly", async () => {
      // Remove child mappings and add parent mapping
      await dbManager.runAsync("DELETE FROM category_rule_mappings");
      await dbManager.runAsync("DELETE FROM effective_category_mappings");
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (1, 1) -- Food (parent) -> Essential
      `);

      // Refresh cache for Food (1) and its children (Groceries=2, Restaurants=3)
      await refreshCategoryMappingCache(dbManager, [1, 2, 3]);

      const transactions = await repository.getAllTransactions({
        filters: { ruleCategory: "Essential" },
      });

      // Both Groceries and Restaurants should inherit from Food parent
      expect(transactions).to.have.lengthOf(2);
    });

    it("should count rule category filtered transactions correctly", async () => {
      const count = await repository.getTransactionCount({
        ruleCategory: "Essential",
      });

      expect(count).to.equal(2);
    });

    it("should calculate statistics for rule category filtered transactions", async () => {
      const stats = await repository.getTransactionStatistics({
        ruleCategory: "Essential",
      });

      expect(stats.total).to.equal(2);
      expect(stats.negativeSum).to.equal(-140); // -100 + -40
    });
  });

  describe("Account Type Filtering", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Purchase 1', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Purchase 2', -50, 'Groceries'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Purchase 3', -75, 'Groceries')
      `);
    });

    it("should filter by single account type", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { accountType: "cash" },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].account).to.equal("Checking");
    });

    it("should filter by multiple account types", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { accountType: ["cash", "investment"] },
      });

      expect(transactions).to.have.lengthOf(2);
      const accounts = transactions.map((t) => t.account).sort();
      expect(accounts).to.deep.equal(["Checking", "Savings"]);
    });

    it("should be case-insensitive for account type matching", async () => {
      const transactions = await repository.getAllTransactions({
        filters: { accountType: "CASH" },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].account).to.equal("Checking");
    });

    it("should handle account name case-insensitivity", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('CHECKING')) ORDER BY name = 'CHECKING' DESC, id LIMIT 1), 'Purchase 4', -25, 'Groceries')
      `);

      const transactions = await repository.getAllTransactions({
        filters: { accountType: "cash" },
      });

      expect(transactions).to.have.lengthOf(2); // Both 'Checking' and 'CHECKING'
    });

    it("should count account type filtered transactions correctly", async () => {
      const count = await repository.getTransactionCount({
        accountType: ["cash", "credit"],
      });

      expect(count).to.equal(2);
    });

    // #1549: reconciliation counts a row with no accounts row as cash; the filter must list it too.
    it("treats a transaction with no account as cash", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-05', NULL, 'Account-less purchase', -10, 'Groceries')
      `);

      const cash = await repository.getAllTransactions({ filters: { accountType: "cash" } });
      const credit = await repository.getAllTransactions({ filters: { accountType: "credit" } });
      const cashCount = await repository.getTransactionCount({ accountType: ["cash"] });

      expect(cash.map((t) => t.account ?? null).sort()).to.deep.equal(["Checking", null]);
      expect(credit.map((t) => t.account)).to.deep.equal(["Credit Card"]);
      expect(cashCount).to.equal(2);
    });
  });

  describe("Combined Filtering", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1) -- Groceries -> Essential
      `);

      // Refresh the effective_category_mappings cache
      await refreshCategoryMappingCache(dbManager, [2]);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -100, 'Groceries'),
        ('2025-01-16', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Grocery Store', -80, 'Groceries'),
        ('2025-01-17', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -50, 'Restaurants'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -90, 'Groceries'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -110, 'Groceries')
      `);
    });

    it("should combine date range and category filters", async () => {
      const transactions = await repository.getAllTransactions({
        filters: {
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          category: "Groceries",
        },
      });

      expect(transactions).to.have.lengthOf(2); // Only January groceries
    });

    it("should combine account type and rule category filters", async () => {
      const transactions = await repository.getAllTransactions({
        filters: {
          accountType: "cash",
          ruleCategory: "Essential",
        },
      });

      // Should get Essential items from Checking only
      expect(transactions).to.have.lengthOf(3);
      transactions.forEach((t) => {
        expect(t.account).to.equal("Checking");
        expect(t.category).to.equal("Groceries");
      });
    });

    it("should combine all filter types", async () => {
      const transactions = await repository.getAllTransactions({
        filters: {
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          category: "Groceries",
          accountType: "cash",
          amountMin: -100,
          amountMax: -90,
        },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].amount).to.equal(-100);
    });

    it("should handle description filter with other filters", async () => {
      const transactions = await repository.getAllTransactions({
        filters: {
          category: "Groceries",
          description: "Grocery",
        },
      });

      expect(transactions).to.have.lengthOf(4); // All grocery store transactions
    });

    it("should return empty result when no transactions match all filters", async () => {
      const transactions = await repository.getAllTransactions({
        filters: {
          category: "Groceries",
          accountType: "credit", // No credit card groceries
        },
      });

      expect(transactions).to.be.an("array").that.is.empty;
    });

    it("should maintain correct count with combined filters", async () => {
      const count = await repository.getTransactionCount({
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        accountType: "cash",
      });

      expect(count).to.equal(2);
    });

    it("should calculate statistics correctly with combined filters", async () => {
      const stats = await repository.getTransactionStatistics({
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        category: "Groceries",
      });

      expect(stats.total).to.equal(2);
      expect(stats.negativeSum).to.equal(-180); // -100 + -80
      expect(stats.average).to.be.closeTo(-90, 0.01);
    });
  });

  describe("Pagination and Sorting", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'A Transaction', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'B Transaction', -200, 'Groceries'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'C Transaction', -50, 'Groceries'),
        ('2025-01-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'D Transaction', -150, 'Groceries'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'E Transaction', -75, 'Groceries')
      `);
    });

    it("should paginate results correctly", async () => {
      const page1 = await repository.getAllTransactions({
        limit: 2,
        offset: 0,
      });

      const page2 = await repository.getAllTransactions({
        limit: 2,
        offset: 2,
      });

      expect(page1).to.have.lengthOf(2);
      expect(page2).to.have.lengthOf(2);

      // Ensure different transactions
      const page1Ids = page1.map((t) => t.id);
      const page2Ids = page2.map((t) => t.id);
      expect(page1Ids).to.not.deep.equal(page2Ids);
    });

    it("should sort by amount ascending", async () => {
      const transactions = await repository.getAllTransactions({
        sortBy: "amount",
        sortOrder: "ASC",
      });

      expect(transactions[0].amount).to.equal(-200);
      expect(transactions[4].amount).to.equal(-50);
    });

    it("should sort by amount descending", async () => {
      const transactions = await repository.getAllTransactions({
        sortBy: "amount",
        sortOrder: "DESC",
      });

      expect(transactions[0].amount).to.equal(-50);
      expect(transactions[4].amount).to.equal(-200);
    });

    it("should sort by date descending by default", async () => {
      const transactions = await repository.getAllTransactions();

      expect(transactions[0].date).to.equal("2025-01-05");
      expect(transactions[4].date).to.equal("2025-01-01");
    });

    it("should prevent SQL injection in sortBy", async () => {
      const transactions = await repository.getAllTransactions({
        sortBy: "date; DROP TABLE transactions; --",
      });

      // Should fallback to default 'date' sorting
      expect(transactions).to.have.lengthOf(5);
    });
  });

  describe("Edge Cases and Regression Prevention", () => {
    it("should handle empty filters object", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, 'Groceries')
      `);

      const transactions = await repository.getAllTransactions({
        filters: {},
      });

      expect(transactions).to.have.lengthOf(1);
    });

    it("should handle undefined filters", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, 'Groceries')
      `);

      const transactions = await repository.getAllTransactions();

      expect(transactions).to.have.lengthOf(1);
    });

    it("should handle null values in optional transaction fields", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, NULL)
      `);

      const transactions = await repository.getAllTransactions();

      expect(transactions[0].category).to.equal("Uncategorized");
    });

    it("should handle very long category names", async () => {
      const longName = "A".repeat(255);
      await dbManager.runAsync(
        `
        INSERT INTO categories (id, name, parent_id) VALUES (100, ?, NULL)
      `,
        [longName],
      );

      await dbManager.runAsync(
        `
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, ?)
      `,
        [longName],
      );

      const transactions = await repository.getAllTransactions({
        filters: { category: longName },
      });

      expect(transactions).to.have.lengthOf(1);
    });

    it("should handle special characters in filters", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test with % and _', -100, 'Groceries')
      `);

      const transactions = await repository.getAllTransactions({
        filters: { description: "%" },
      });

      expect(transactions).to.have.lengthOf(1);
    });

    it("should handle amountMin = 0 correctly", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Expense', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Income', 100, 'Salary')
      `);

      const transactions = await repository.getAllTransactions({
        filters: { amountMin: 0 },
      });

      expect(transactions).to.have.lengthOf(1);
      expect(transactions[0].description).to.equal("Income");
    });

    it("should handle invalid date formats gracefully", async () => {
      // Database should handle this, but test the behavior
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category)
        VALUES ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, 'Groceries')
      `);

      const transactions = await repository.getAllTransactions({
        filters: {
          dateFrom: "invalid-date",
        },
      });

      // Query should execute without error
      expect(transactions).to.be.an("array");
    });
  });

  describe("Query Consistency", () => {
    /**
     * These tests ensure that the same filter logic is applied consistently
     * across getAllTransactions, getTransactionCount, and getTransactionStatistics
     */
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
        (2, 1) -- Groceries -> Essential
      `);

      // Refresh the effective_category_mappings cache
      await refreshCategoryMappingCache(dbManager, [2]);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery 1', -100, 'Groceries'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery 2', -150, 'Groceries'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Grocery 3', -80, 'Groceries'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery 4', -120, 'Groceries')
      `);
    });

    it("should return consistent results across all methods with date filter", async () => {
      const filters = { dateFrom: "2025-01-01", dateTo: "2025-01-31" };

      const transactions = await repository.getAllTransactions({ filters });
      const count = await repository.getTransactionCount(filters);
      const stats = await repository.getTransactionStatistics(filters);

      expect(transactions).to.have.lengthOf(count);
      expect(stats.total).to.equal(count);
      expect(stats.total).to.equal(3);
    });

    it("should return consistent results with category filter", async () => {
      const filters = { category: "Groceries" };

      const transactions = await repository.getAllTransactions({ filters });
      const count = await repository.getTransactionCount(filters);
      const stats = await repository.getTransactionStatistics(filters);

      expect(transactions).to.have.lengthOf(count);
      expect(stats.total).to.equal(count);
      expect(stats.total).to.equal(4);
    });

    it("should return consistent results with account type filter", async () => {
      // Note: 'Checking' account has account_type 'cash', not 'checking'
      const filters = { accountType: "cash" };

      const transactions = await repository.getAllTransactions({ filters });
      const count = await repository.getTransactionCount(filters);
      const stats = await repository.getTransactionStatistics(filters);

      expect(transactions).to.have.lengthOf(count);
      expect(stats.total).to.equal(count);
      expect(stats.total).to.equal(3);
    });

    it("should return consistent results with rule category filter", async () => {
      const filters = { ruleCategory: "Essential" };

      const transactions = await repository.getAllTransactions({ filters });
      const count = await repository.getTransactionCount(filters);
      const stats = await repository.getTransactionStatistics(filters);

      expect(transactions).to.have.lengthOf(count);
      expect(stats.total).to.equal(count);
    });

    it("should return consistent results with combined filters", async () => {
      // Note: 'Checking' account has account_type 'cash', not 'checking'
      const filters = {
        dateFrom: "2025-01-01",
        dateTo: "2025-01-31",
        accountType: "cash",
        category: "Groceries",
      };

      const transactions = await repository.getAllTransactions({ filters });
      const count = await repository.getTransactionCount(filters);
      const stats = await repository.getTransactionStatistics(filters);

      expect(transactions).to.have.lengthOf(count);
      expect(stats.total).to.equal(count);
      expect(stats.total).to.equal(2);
      expect(stats.negativeSum).to.equal(-250);
    });
  });

  describe("Search box and range rows (#2429)", () => {
    beforeEach(async () => {
      await dbManager.runAsync("INSERT OR IGNORE INTO transfers (id, from_account_id, to_account_id) VALUES (7, 1, 2)");
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category, transfer_id) VALUES
        (101, '2025-02-01', 1, 'Corner Market', -42.17, 'Groceries', NULL),
        (102, '2025-02-03', 1, 'Fuel Stop', -38.5, 'Gas', NULL),
        (103, '2025-02-05', 1, 'To savings', -200, NULL, 7)
      `);
    });

    it("finds a transaction by words in its category, not just its description", async () => {
      const rows = await repository.getAllTransactions({ filters: { description: "grocer" } });
      expect(rows.map((t) => t.id)).to.deep.equal([101]);
    });

    it("finds a transaction by its amount, either sign", async () => {
      expect((await repository.getAllTransactions({ filters: { description: "42.17" } })).map((t) => t.id)).to.deep.equal([101]);
      expect((await repository.getAllTransactions({ filters: { description: "-38.5" } })).map((t) => t.id)).to.deep.equal([102]);
    });

    it("lists every filtered row for the range line, with what its bucket and transfer read from", async () => {
      const rows = await repository.getRangeRows({ dateFrom: "2025-02-02" });
      expect(rows.map((t) => t.id).sort()).to.deep.equal([102, 103]);
      const transfer = rows.find((t) => t.id === 103);
      expect(transfer).to.include({ date: "2025-02-05", amount: -200, category: "Uncategorized", transfer_id: 7 });
      expect(rows.find((t) => t.id === 102)).to.include({ category: "Gas", transfer_id: null });
    });
  });
});
