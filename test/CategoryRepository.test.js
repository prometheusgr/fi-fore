const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("CategoryRepository - Auto-organization", () => {
  let services;
  let categoryRepo;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-auto-org"),
    );
    services = createTestServices(dbManager);
    categoryRepo = services.categoryRepo;

    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Clear test data
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM categories");
  });

  describe("syncCategoriesFromTransactions with auto-organization", () => {
    it("should place category with all negative amounts under Expense", async () => {
      // Insert transactions with negative amounts (expenses)
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Store purchase", -50.0, "Groceries"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-02", "Checking", "More groceries", -30.0, "Groceries"],
      );

      // Sync categories
      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2); // Should add "Expense" and "Groceries"

      // Verify Expense root category was created
      const expenseRoot = await categoryRepo.getCategoryByName("Expense");
      expect(expenseRoot).to.not.be.null;
      expect(expenseRoot.parent_id).to.be.null;

      // Verify Groceries is under Expense
      const groceries = await categoryRepo.getCategoryByName("Groceries");
      expect(groceries).to.not.be.null;
      expect(groceries.parent_id).to.equal(expenseRoot.id);
    });

    it("should place category with all positive amounts under Income", async () => {
      // Insert transactions with positive amounts (income)
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-15", "Checking", "Salary payment", 3000.0, "Salary"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-20", "Checking", "Bonus", 500.0, "Salary"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2); // Should add "Income" and "Salary"

      // Verify Income root category was created
      const incomeRoot = await categoryRepo.getCategoryByName("Income");
      expect(incomeRoot).to.not.be.null;
      expect(incomeRoot.parent_id).to.be.null;

      // Verify Salary is under Income
      const salary = await categoryRepo.getCategoryByName("Salary");
      expect(salary).to.not.be.null;
      expect(salary.parent_id).to.equal(incomeRoot.id);
    });

    it("should place category with majority negative amounts under Expense", async () => {
      // Insert mixed amounts but majority negative
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Purchase", -100.0, "Shopping"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-02", "Checking", "Purchase", -50.0, "Shopping"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-03", "Checking", "Refund", 20.0, "Shopping"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2); // "Expense" and "Shopping"

      const expenseRoot = await categoryRepo.getCategoryByName("Expense");
      const shopping = await categoryRepo.getCategoryByName("Shopping");

      expect(shopping.parent_id).to.equal(expenseRoot.id);
    });

    it("should place category with majority positive amounts under Income", async () => {
      // Insert mixed amounts but majority positive
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Payment", 1000.0, "Freelance"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-15", "Checking", "Payment", 1500.0, "Freelance"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-20", "Checking", "Fee", -50.0, "Freelance"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2); // "Income" and "Freelance"

      const incomeRoot = await categoryRepo.getCategoryByName("Income");
      const freelance = await categoryRepo.getCategoryByName("Freelance");

      expect(freelance.parent_id).to.equal(incomeRoot.id);
    });

    it("should default to Expense when amounts are equally split", async () => {
      // Insert equal positive and negative amounts
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Purchase", -100.0, "Mixed"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-02", "Checking", "Refund", 100.0, "Mixed"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2);

      const expenseRoot = await categoryRepo.getCategoryByName("Expense");
      const mixed = await categoryRepo.getCategoryByName("Mixed");

      // Default to Expense when equal
      expect(mixed.parent_id).to.equal(expenseRoot.id);
    });

    it("should not reparent existing categories", async () => {
      // Create a pre-existing category with a custom parent
      const customParentId = await categoryRepo.createCategory(
        "Custom Parent",
        null,
      );
      await categoryRepo.createCategory("ExistingCategory", customParentId);

      // Add transactions that would normally trigger reparenting
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Purchase", -50.0, "ExistingCategory"],
      );

      await categoryRepo.syncCategoriesFromTransactions();

      // Verify the category still has its original parent
      const existing = await categoryRepo.getCategoryByName("ExistingCategory");
      expect(existing.parent_id).to.equal(customParentId);
    });

    it("should handle multiple new categories with different types", async () => {
      // Add transactions for multiple categories
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Food purchase", -50.0, "Food"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-02", "Checking", "Salary", 3000.0, "Wages"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-03", "Checking", "Gas", -40.0, "Transport"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-04", "Checking", "Dividend", 100.0, "Investment"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      // Should add: Expense, Income, Food, Wages, Transport, Investment
      expect(added).to.equal(6);

      const expenseRoot = await categoryRepo.getCategoryByName("Expense");
      const incomeRoot = await categoryRepo.getCategoryByName("Income");

      const food = await categoryRepo.getCategoryByName("Food");
      const transport = await categoryRepo.getCategoryByName("Transport");
      const wages = await categoryRepo.getCategoryByName("Wages");
      const investment = await categoryRepo.getCategoryByName("Investment");

      expect(food.parent_id).to.equal(expenseRoot.id);
      expect(transport.parent_id).to.equal(expenseRoot.id);
      expect(wages.parent_id).to.equal(incomeRoot.id);
      expect(investment.parent_id).to.equal(incomeRoot.id);
    });

    it("should reuse existing Expense/Income roots if they already exist", async () => {
      // Pre-create the root categories
      const preExistingExpenseId = await categoryRepo.createCategory(
        "Expense",
        null,
      );
      const preExistingIncomeId = await categoryRepo.createCategory(
        "Income",
        null,
      );

      // Add transactions
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Purchase", -50.0, "Utilities"],
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-02", "Checking", "Bonus", 500.0, "Bonus"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      // Should only add the 2 new categories (not Expense/Income again)
      expect(added).to.equal(2);

      const utilities = await categoryRepo.getCategoryByName("Utilities");
      const bonus = await categoryRepo.getCategoryByName("Bonus");

      expect(utilities.parent_id).to.equal(preExistingExpenseId);
      expect(bonus.parent_id).to.equal(preExistingIncomeId);
    });

    it("should handle zero amounts by defaulting to Expense", async () => {
      // Add transaction with zero amount
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) 
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)`,
        ["2026-01-01", "Checking", "Zero transaction", 0.0, "ZeroCategory"],
      );

      const { addedCount: added } = await categoryRepo.syncCategoriesFromTransactions();

      expect(added).to.equal(2);

      const expenseRoot = await categoryRepo.getCategoryByName("Expense");
      const zeroCat = await categoryRepo.getCategoryByName("ZeroCategory");

      // Default to Expense for zero amounts
      expect(zeroCat.parent_id).to.equal(expenseRoot.id);
    });
  });
});
