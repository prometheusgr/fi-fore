const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("AccountService", () => {
  let service;
  let dbManager;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("account-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.accountService;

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
      (4, 'Food', 3)
    `);

    // Set up test accounts
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'cash'),
      (3, 'Investment', 'investment'),
      (4, 'Credit Card', 'credit')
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
  });

  describe("getEndOfMonthCashBalance", () => {
    beforeEach(async () => {
      // Insert test transactions across multiple months
      // Month 1: 2024-10
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Opening Balance', 1000, 'Income'),
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3000, 'Salary'),
        ('2024-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -200, 'Food'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Transfer In', 500, 'Income'),
        ('2024-10-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Transfer Out', -500, 'Expenses')
      `);

      // Month 2: 2024-11
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-11-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3000, 'Salary'),
        ('2024-11-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -250, 'Food'),
        ('2024-11-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Interest', 10, 'Income')
      `);

      // Month 3: 2024-12
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-12-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3200, 'Salary'),
        ('2024-12-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -300, 'Food'),
        ('2024-12-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Deposit', 1000, 'Income')
      `);
    });

    it("should return end-of-month cash balance for October 2024", async () => {
      const balance = await service.getEndOfMonthCashBalance("2024-10");

      // Expected:
      // Checking: 1000 + 3000 - 200 - 500 = 3300
      // Savings: 500
      // Total: 3800
      expect(balance).to.equal(3800);
    });

    it("should return cumulative cash balance for November 2024", async () => {
      const balance = await service.getEndOfMonthCashBalance("2024-11");

      // Expected (cumulative from Oct + Nov):
      // From Oct: 3800
      // Nov transactions: 3000 - 250 + 10 = 2760
      // Total: 6560
      expect(balance).to.equal(6560);
    });

    it("should return cumulative cash balance for December 2024", async () => {
      const balance = await service.getEndOfMonthCashBalance("2024-12");

      // Expected (cumulative from Oct + Nov + Dec):
      // From Nov: 6560
      // Dec transactions: 3200 - 300 + 1000 = 3900
      // Total: 10460
      expect(balance).to.equal(10460);
    });

    it("should return null for a month with no data", async () => {
      const balance = await service.getEndOfMonthCashBalance("2024-09");
      expect(balance).to.be.null;
    });

    it("carries the last balance into later months without transactions (#662)", async () => {
      const balance = await service.getEndOfMonthCashBalance("2025-12");
      expect(balance).to.equal(10460);
    });

    it("should return null for a month after the current one", async () => {
      const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
      const balance = await service.getEndOfMonthCashBalance(addMonths(getCurrentMonth(), 1));
      expect(balance).to.be.null;
    });

    it("should only include cash accounts, not credit or investment", async () => {
      // Add some credit card transactions that should be excluded
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Purchase', -100, 'Food'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Investment')) ORDER BY name = 'Investment' DESC, id LIMIT 1), 'Stock Purchase', -1000, 'Expenses')
      `);

      const balance = await service.getEndOfMonthCashBalance("2024-10");

      // Should still be 3800 (credit and investment excluded)
      expect(balance).to.equal(3800);
    });

    it("should handle months with only negative transactions", async () => {
      // Clear existing transactions and add only negative ones
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Fee', -50, 'Expenses'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Another Fee', -25, 'Expenses')
      `);

      const balance = await service.getEndOfMonthCashBalance("2024-10");
      expect(balance).to.equal(-75);
    });

    it("should handle multiple cash accounts correctly", async () => {
      // Clear and set up specific scenario
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit', 1000, 'Income'),
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Deposit', 2000, 'Income'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Withdrawal', -200, 'Expenses'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Withdrawal', -100, 'Expenses')
      `);

      const balance = await service.getEndOfMonthCashBalance("2024-10");
      // Checking: 1000 - 200 = 800
      // Savings: 2000 - 100 = 1900
      // Total: 2700
      expect(balance).to.equal(2700);
    });
  });

  describe("getMonthlyBalancesByType", () => {
    it("should include cash account type balances", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit', 1000, 'Income'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Deposit', 500, 'Income')
      `);

      const balances = await service.getMonthlyBalancesByType();
      const cashBalance = balances.find(
        (b) => b.month === "2024-10" && b.account_type === "cash"
      );

      expect(cashBalance).to.exist;
      expect(cashBalance.balance).to.equal(1500);
    });
  });

  describe("statement-day boundary (#678)", () => {
    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM statement_balances");
    });

    it("counts a statement-day transaction once, so the past month agrees with the current balance", async () => {
      // The closing balance on 2026-02-10 already contains that day's -300.
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2026-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 1000, 'Salary'),
        ('2026-02-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -300, 'Expenses'),
        ('2026-02-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Food', -200, 'Food')
      `);
      await dbManager.runAsync(`
        INSERT INTO statement_balances (account_id, statement_date, balance)
        VALUES (1, '2026-02-10', 700)
      `);

      const balances = await service.getMonthlyBalancesByType();
      const endOf = (month) =>
        balances.find((b) => b.month === month && b.account_type === "cash")
          ?.balance;

      // January closed at 1000 (salary in, nothing out yet).
      expect(endOf("2026-01")).to.equal(1000);
      // February closed at the statement balance plus what came after that day.
      expect(endOf("2026-02")).to.equal(500);
    });
  });

  describe("a statement balance of zero (#1412)", () => {
    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM statement_balances");
    });

    it("anchors the account at 0, not at the sum of its transactions", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -45, 'Food'),
        ('2026-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Books', -60, 'Food')
      `);
      await dbManager.runAsync(`
        INSERT INTO statement_balances (account_id, statement_date, balance)
        VALUES (1, '2026-02-01', 0)
      `);

      const checking = (await service.getAllAccountsWithStats()).find((a) => a.name === "Checking");

      expect(checking.latest_statement_balance).to.equal(0);
      expect(checking.calculated_balance).to.equal(0);
      expect(checking.balance_discrepancy).to.equal(0);
    });
  });
});
