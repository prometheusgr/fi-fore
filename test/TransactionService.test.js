const { expect } = require("chai");
const { TransactionService } = require("../dist/services/TransactionService");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { CategoryService } = require("../dist/services/CategoryService");
const { CategoryRepository } = require("../dist/repositories/CategoryRepository");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { CategoryRuleService } = require("../dist/services/CategoryRuleService");
const { CategoryRuleRepository } = require("../dist/repositories/CategoryRuleRepository");

describe("TransactionService", () => {
  let service;
  let repository;
  let dbManager;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = `test/data/test-transaction-service-${Date.now()}.sqlite`;
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    repository = new TransactionRepository(dbManager);
    const categoryService = new CategoryService(
      new CategoryRepository(dbManager),
      new BudgetRuleRepository(dbManager),
    );
    service = new TransactionService(
      repository,
      categoryService,
      new CategoryRuleService(new CategoryRuleRepository(dbManager), repository, categoryService),
    );

    // Wait for database to initialize
    await dbManager.waitUntilReady();

    // Clean up default data
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM budget_rules WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");

    // Set up test categories
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Food', NULL),
      (2, 'Groceries', 1),
      (3, 'Restaurants', 1),
      (4, 'Transportation', NULL),
      (5, 'Gas', 4)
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
    if (service) {
      await service.cleanup();
    }
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up transactions after each test
    await dbManager.runAsync("DELETE FROM transactions");
  });

  describe("getSummary", () => {
    it("should return balance and recent transactions", async () => {
      // Insert test transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Opening Balance', 1000, 'Income'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5, 'Food'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
      `);

      const summary = await service.getSummary();

      expect(summary).to.have.property("balance");
      expect(summary).to.have.property("recentTransactions");
      expect(summary.balance).to.equal(895); // 1000 - 5 - 100
      expect(summary.recentTransactions).to.have.lengthOf(3);
    });

    it("should limit recent transactions to 10", async () => {
      // Insert 15 transactions
      for (let i = 1; i <= 15; i++) {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category)
          VALUES ('2025-01-${String(i).padStart(2, "0")}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction ${i}', -10, 'Food')
        `);
      }

      const summary = await service.getSummary();

      expect(summary.recentTransactions).to.have.lengthOf(10);
    });

    it("should return zero balance with no transactions", async () => {
      const summary = await service.getSummary();

      expect(summary.balance).to.equal(0);
      expect(summary.recentTransactions).to.be.empty;
    });
  });

  describe("getAllTransactions", () => {
    beforeEach(async () => {
      // Insert test data for filtering tests
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5, 'Food'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Deposit', 1000, 'Income'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1500, 'Housing'),
        ('2025-02-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Gas', -50, 'Gas')
      `);
    });

    it("should return all transactions without filters", async () => {
      const result = await service.getAllTransactions();

      expect(result.transactions).to.have.lengthOf(5);
      expect(result.total).to.equal(5);
      expect(result.page).to.equal(1);
      expect(result.pages).to.equal(1);
    });

    it("should filter by date range", async () => {
      const result = await service.getAllTransactions({
        filters: { dateFrom: "2025-02-01", dateTo: "2025-02-28" },
      });

      expect(result.transactions).to.have.lengthOf(2);
      expect(result.transactions.every((t) => t.date >= "2025-02-01")).to.be
        .true;
    });

    it("should filter by category", async () => {
      const result = await service.getAllTransactions({
        filters: { category: "Groceries" },
      });

      expect(result.transactions).to.have.lengthOf(1);
      expect(result.transactions[0].category).to.equal("Groceries");
    });

    it("should filter by account", async () => {
      const result = await service.getAllTransactions({
        filters: { account: "Checking" },
      });

      expect(result.transactions).to.have.lengthOf(3);
      expect(result.transactions.every((t) => t.account === "Checking")).to.be
        .true;
    });

    it("should filter by account type", async () => {
      const result = await service.getAllTransactions({
        filters: { accountType: "cash" },
      });

      expect(result.transactions).to.have.lengthOf(3);
      expect(result.transactions.every((t) => t.account === "Checking")).to.be
        .true;
    });

    it("should filter by description", async () => {
      const result = await service.getAllTransactions({
        filters: { description: "Gro" },
      });

      expect(result.transactions).to.have.lengthOf(1);
      expect(result.transactions[0].description).to.include("Groceries");
    });

    it("should filter by amount range", async () => {
      const result = await service.getAllTransactions({
        filters: { amountMin: -100, amountMax: -10 },
      });

      expect(result.transactions).to.have.lengthOf(2); // -100 and -50
    });

    it("should support pagination", async () => {
      const page1 = await service.getAllTransactions({ limit: 2, offset: 0 });
      const page2 = await service.getAllTransactions({ limit: 2, offset: 2 });

      expect(page1.transactions).to.have.lengthOf(2);
      expect(page2.transactions).to.have.lengthOf(2);
      expect(page1.page).to.equal(1);
      expect(page2.page).to.equal(2);
      expect(page1.pages).to.equal(3); // 5 transactions / 2 per page
    });

    it("should support sorting", async () => {
      const ascResult = await service.getAllTransactions({
        sortBy: "amount",
        sortOrder: "ASC",
      });

      expect(ascResult.transactions[0].amount).to.equal(-1500);
      expect(ascResult.transactions[4].amount).to.equal(1000);

      const descResult = await service.getAllTransactions({
        sortBy: "amount",
        sortOrder: "DESC",
      });

      expect(descResult.transactions[0].amount).to.equal(1000);
      expect(descResult.transactions[4].amount).to.equal(-1500);
    });

    it("should return statistics for filtered transactions", async () => {
      const result = await service.getAllTransactions({
        filters: { dateFrom: "2025-01-01", dateTo: "2025-01-31" },
      });

      expect(result.statistics).to.have.property("positiveSum");
      expect(result.statistics).to.have.property("negativeSum");
      expect(result.statistics).to.have.property("total");
      expect(result.statistics.positiveSum).to.equal(1000);
      expect(result.statistics.negativeSum).to.equal(-105); // -5 + -100
    });

    it("should combine multiple filters", async () => {
      const result = await service.getAllTransactions({
        filters: {
          dateFrom: "2025-01-01",
          dateTo: "2025-01-31",
          accountType: "cash",
          amountMax: -50,
        },
      });

      expect(result.transactions).to.have.lengthOf(1);
      expect(result.transactions[0].description).to.equal("Groceries");
    });
  });

  describe("CSV Import - parseCSVWithValidation", () => {
    it("should validate valid CSV data", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food
2025-01-02,Checking,Groceries,-100.50,Groceries`;

      const result = await service.previewImport(csvContent);

      expect(result.success).to.be.true;
      expect(result.transactions).to.have.lengthOf(2);
      expect(result.validation.validRows).to.equal(2);
      expect(result.validation.totalRows).to.equal(2);
    });

    it("should detect missing required fields", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
,Checking,Missing Date,,,Food
2025-01-02,Checking,Missing Amount,,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.validation.missingRequiredFields).to.be.greaterThan(0);
      expect(result.validation.validRows).to.equal(0);
    });

    it("should detect invalid date format", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
01/01/2025,Checking,Bad Date Format,-5.00,Food
2025-13-45,Checking,Invalid Date,-10.00,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.validation.invalidDates).to.be.greaterThan(0);
      expect(result.validation.validRows).to.equal(0);
    });

    it("should detect invalid amount format", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Non-numeric amount,abc,Food
2025-01-02,Checking,Multiple decimals,-10.50.25,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.validation.invalidAmounts).to.be.greaterThan(0);
      expect(result.validation.validRows).to.equal(0);
    });

    it("should warn about empty descriptions", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,,-5.00,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.transactions[0].issues).to.have.lengthOf(1);
      expect(result.transactions[0].issues[0].type).to.equal("warning");
      expect(result.transactions[0].issues[0].column).to.equal("description");
    });

    it("should detect existing duplicates in database", async () => {
      // Insert an existing transaction
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5.00, 'Food')
      `);

      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food
2025-01-02,Checking,New Transaction,-10.00,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.existingDuplicates).to.equal(1);
      expect(result.validation.validRows).to.equal(1); // Only the new transaction
    });

    it("should handle CSV without headers", async () => {
      const csvContent = `2025-01-01,Coffee,-5.00
2025-01-02,Groceries,-100.50`;

      const result = await service.previewImport(csvContent);

      expect(result.success).to.be.true;
      expect(result.transactions).to.have.lengthOf(2);
    });

    it("should handle quoted fields with commas", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,"Coffee, Pastry",-5.00,Food`;

      const result = await service.previewImport(csvContent);

      expect(result.transactions[0].description).to.equal("Coffee, Pastry");
    });
  });

  describe("CSV Import - importTransactions", () => {
    it("should import valid transactions", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food
2025-01-02,Checking,Groceries,-100.50,Groceries`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.true;
      expect(result.count).to.equal(2);
      expect(result.message).to.include(
        "Successfully imported 2 transaction(s)",
      );

      // Verify transactions were inserted
      const transactions = await dbManager.allAsync(
        "SELECT * FROM transactions",
      );
      expect(transactions).to.have.lengthOf(2);
    });

    it("should skip duplicate transactions", async () => {
      // Insert existing transaction
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category, original_category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5.00, 'Food', 'Food')
      `);

      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food
2025-01-02,Checking,Groceries,-100.50,Groceries`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.true;
      expect(result.count).to.equal(1);
      expect(result.duplicatesFound).to.equal(1);
      expect(result.message).to.include("Skipped 1 duplicate(s)");
    });

    it("should fail if all transactions are duplicates", async () => {
      // Insert existing transactions
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category, original_category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5.00, 'Food', 'Food'),
        ('2025-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100.50, 'Groceries', 'Groceries')
      `);

      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food
2025-01-02,Checking,Groceries,-100.50,Groceries`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.false;
      expect(result.message).to.include(
        "All 2 valid transaction(s) are duplicates",
      );
    });

    it("should fail if all transactions have validation errors", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
invalid-date,Checking,Bad Transaction,abc,Food`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.false;
      expect(result.message).to.include(
        "All 1 transaction(s) have validation errors",
      );
      expect(result.invalidRecords).to.equal(1);
    });

    it("should import valid transactions and skip invalid ones", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Valid Transaction,-5.00,Food
invalid-date,Checking,Invalid Transaction,-10.00,Food
2025-01-03,Checking,Another Valid,-15.00,Food`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.true;
      expect(result.count).to.equal(2);
      expect(result.invalidRecords).to.equal(1);
      expect(result.message).to.include("Skipped 1 invalid record(s)");
    });

    it("should set original_category on import", async () => {
      const csvContent = `Date,Account,Description,Amount,Category
2025-01-01,Checking,Coffee,-5.00,Food`;

      await service.importTransactions(csvContent);

      const transactions = await dbManager.allAsync(
        "SELECT category, original_category FROM transactions WHERE description = 'Coffee'",
      );

      expect(transactions[0].category).to.equal("Food");
      expect(transactions[0].original_category).to.equal("Food");
    });

    it("should handle empty CSV", async () => {
      const csvContent = ``;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.false;
      expect(result.message).to.include("No data lines found");
    });
  });

  describe("updateTransactionCategory", () => {
    it("should update transaction category", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category, original_category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5.00, 'Uncategorized', 'Uncategorized')
      `);

      const transaction = await dbManager.allAsync(
        "SELECT id FROM transactions WHERE description = 'Coffee'",
      );
      const id = transaction[0].id;

      await service.updateTransactionCategory(id, "Food");

      const updated = await dbManager.allAsync(
        "SELECT category, original_category FROM transactions WHERE id = ?",
        [id],
      );

      expect(updated[0].category).to.equal("Food");
      expect(updated[0].original_category).to.equal("Uncategorized"); // Should not change
    });
  });

  describe("deleteTransaction", () => {
    it("should delete transaction by id", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -5.00, 'Food')
      `);

      const transaction = await dbManager.allAsync(
        "SELECT id FROM transactions WHERE description = 'Coffee'",
      );
      const id = transaction[0].id;

      await service.deleteTransaction(id);

      const deleted = await dbManager.allAsync(
        "SELECT * FROM transactions WHERE id = ?",
        [id],
      );

      expect(deleted).to.be.empty;
    });
  });

  describe("getMonthlySummary", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -50, 'Restaurants'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -120, 'Groceries'),
        ('2025-02-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Dividend', 100, 'Income')
      `);
    });

    it("should return monthly summary", async () => {
      const summary = await service.getMonthlySummary();

      expect(summary).to.have.lengthOf.at.least(2);
      const jan = summary.find((s) => s.month === "2025-01");
      expect(jan).to.exist;
    });

    it("should filter by account type", async () => {
      const summary = await service.getMonthlySummary(["cash"]);

      // Should only include Checking account (account_type='cash')
      const hasInvestment = summary.some(
        (s) => s.category === "Income" && s.month === "2025-02",
      );
      expect(hasInvestment).to.be.false;
    });
  });

  describe("getLatestMonthWithTransactions", () => {
    it("should return latest month", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction 1', -10, 'Food'),
        ('2025-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction 2', -20, 'Food')
      `);

      const latestMonth = await service.getLatestMonthWithTransactions();

      expect(latestMonth).to.equal("2025-03");
    });

    it("should return null when no transactions", async () => {
      const latestMonth = await service.getLatestMonthWithTransactions();

      expect(latestMonth).to.be.null;
    });
  });
  describe("getTransactionMonthRange (#1293)", () => {
    it("returns the first and last month with a transaction", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction 2', -20, 'Food'),
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction 1', -10, 'Food'),
        ('2025-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transaction 3', -10, 'Food')
      `);

      expect(await service.getTransactionMonthRange()).to.deep.equal({
        earliest: "2025-01",
        latest: "2025-03",
      });
    });

    it("returns null when no transactions", async () => {
      expect(await service.getTransactionMonthRange()).to.be.null;
    });
  });
});
