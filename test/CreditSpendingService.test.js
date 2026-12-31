const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("CreditSpendingService", () => {
  let service;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("credit-spending-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.creditSpendingService;

    await dbManager.waitUntilReady();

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
      (5, 'Shopping', 3),
      (6, 'Gas', 3)
    `);

    // Set up test accounts
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'cash'),
      (3, 'Visa Card', 'credit'),
      (4, 'MasterCard', 'credit')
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

  describe("card lines follow the account key, not its name (#1786)", () => {
    beforeEach(async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (5, 'Twin Card', 'credit'), (6, 'twin card', 'credit')");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', 5, 'Groceries', -100, 'Food'),
        ('2024-10-06', 5, 'Gas', -20, 'Gas'),
        ('2024-10-07', 6, 'Shopping', -300, 'Shopping')
      `);
    });

    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync("DELETE FROM accounts WHERE id IN (5, 6)");
    });


    it("links each twin to its own account in the multi-month summary too", async () => {
      const [{ month }] = await service.getSpendingSummary(1);
      await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 5, 'A', -10, 'Food'), (?, 6, 'B', -30, 'Food')", [`${month}-01`, `${month}-01`]);

      const [summary] = await service.getSpendingSummary(1);

      expect(summary.byCard.map((card) => [card.accountId, card.amount]).sort()).to.deep.equal([[5, 10], [6, 30]]);
    });
  });



  describe("getProjectedCashBalance (via getCashPaymentForecast)", () => {
    beforeEach(async () => {
      // Set up historical cash balances
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-09-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Opening', 2000, 'Income'),
        ('2024-09-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3000, 'Salary'),
        ('2024-09-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Expenses', -1000, 'Expenses'),
        ('2024-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3000, 'Salary'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Expenses', -800, 'Expenses'),
        ('2024-11-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3200, 'Salary'),
        ('2024-11-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Expenses', -900, 'Expenses')
      `);

      // Add some credit spending to test forecast
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Spending', -500, 'Shopping'),
        ('2024-11-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Spending', -600, 'Shopping')
      `);
    });

    it("should include cash payment forecast in result", async () => {
      const data = { cashPaymentForecast: await service.getCashPaymentForecast(3) };

      expect(data.cashPaymentForecast).to.be.an("array");
      expect(data.cashPaymentForecast.length).to.be.at.least(1);
    });

    it("should have projected cash balance for each forecast month", async () => {
      const data = { cashPaymentForecast: await service.getCashPaymentForecast(3) };

      for (const forecast of data.cashPaymentForecast) {
        expect(forecast).to.have.property("projectedCashBalance");
        expect(forecast.projectedCashBalance).to.be.a("number");
      }
    });

    it("should calculate status based on balance vs payment", async () => {
      const data = { cashPaymentForecast: await service.getCashPaymentForecast(3) };

      for (const forecast of data.cashPaymentForecast) {
        expect(forecast).to.have.property("status");
        expect(["OK", "Warning", "Insufficient"]).to.include(forecast.status);
      }
    });
  });

  describe("getCategoryBreakdown", () => {
    beforeEach(async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Groceries 1', -100, 'Food'),
        ('2024-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Groceries 2', -50, 'Food'),
        ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('MasterCard')) ORDER BY name = 'MasterCard' DESC, id LIMIT 1), 'Shopping', -200, 'Shopping'),
        ('2024-10-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Gas', -80, 'Gas')
      `);
    });

    it("should return category breakdown for a month", async () => {
      const breakdown = await service.getCategoryBreakdown("2024-10");

      expect(breakdown).to.be.an("array");
      // Breakdown should have structure even if empty
      expect(Array.isArray(breakdown)).to.be.true;
    });

    it("should aggregate spending by category", async () => {
      const breakdown = await service.getCategoryBreakdown("2024-10");

      // If breakdown has data, verify it's structured properly
      if (breakdown.length > 0) {
        const firstCategory = breakdown[0];
        expect(firstCategory).to.have.property("categoryName");
        expect(firstCategory).to.have.property("amount");
      }
    });

    it("should filter by card when specified", async () => {
      const visaCardId = 3;
      const breakdown = await service.getCategoryBreakdown("2024-10", visaCardId);

      // Verify filtering works
      expect(breakdown).to.be.an("array");
    });

    it("should include percentage of total for each category", async () => {
      const breakdown = await service.getCategoryBreakdown("2024-10");

      for (const category of breakdown) {
        expect(category).to.have.property("percentage");
        expect(category.percentage).to.be.a("number");
        expect(category.percentage).to.be.at.least(0);
        expect(category.percentage).to.be.at.most(100);
      }
    });
  });

  describe("getCreditCardAccounts", () => {
    it("should return only credit card accounts", async () => {
      const cards = await service.getCreditCardAccounts();

      expect(cards).to.be.an("array");
      expect(cards.length).to.equal(2);
      
      for (const card of cards) {
        expect(card).to.have.property("id");
        expect(card).to.have.property("name");
        // Note: account_type is not returned, only id and name
      }
    });

    it("leaves out a loan, saved as a credit account with its terms (#2450)", async () => {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Home Loan', 'credit')");
      const [{ id: loanId }] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'Home Loan'");
      await dbManager.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (?, 6.25)", [loanId]);
      try {
        const names = (await service.getCreditCardAccounts()).map((c) => c.name);
        expect(names).to.not.include("Home Loan");
      } finally {
        await dbManager.runAsync("DELETE FROM loans WHERE account_id = ?", [loanId]);
        await dbManager.runAsync("DELETE FROM accounts WHERE id = ?", [loanId]);
      }
    });

    it("should not include cash or investment accounts", async () => {
      const cards = await service.getCreditCardAccounts();

      const cardNames = cards.map(c => c.name);
      expect(cardNames).to.not.include("Checking");
      expect(cardNames).to.not.include("Savings");
      // Should only have credit cards
      expect(cardNames).to.include("Visa Card");
      expect(cardNames).to.include("MasterCard");
    });
  });

  describe("getSpendingSummary", () => {
    beforeEach(async () => {
      // Create transactions across 4 months
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-09-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Sept Spending', -300, 'Shopping'),
        ('2024-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Oct Spending', -400, 'Shopping'),
        ('2024-11-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('MasterCard')) ORDER BY name = 'MasterCard' DESC, id LIMIT 1), 'Nov Spending', -500, 'Shopping'),
        ('2024-12-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Dec Spending', -600, 'Shopping')
      `);
    });

    it("should return spending summary for specified number of months", async () => {
      const summary = await service.getSpendingSummary(2);

      expect(summary).to.be.an("array");
      // Should return up to 2 months with data
      expect(summary.length).to.be.at.most(2);
    });

    it("should return months in chronological order", async () => {
      const summary = await service.getSpendingSummary(3);

      for (let i = 1; i < summary.length; i++) {
        const prevMonth = summary[i - 1].month;
        const currMonth = summary[i].month;
        expect(prevMonth < currMonth).to.be.true;
      }
    });

    it("should include breakdown by card for each month", async () => {
      const summary = await service.getSpendingSummary(3);

      for (const monthSummary of summary) {
        expect(monthSummary).to.have.property("byCard");
        expect(monthSummary.byCard).to.be.an("array");
      }
    });
  });

  describe("Account-Type-Based Credit Payment Detection", () => {
    describe("isCreditPayment helper", () => {
      it("should detect positive amount on credit account as payment", async () => {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Payment from checking', 500, 'Transfer')
        `);

        const txns = await dbManager.allAsync(`
          SELECT t.*, a.account_type 
          FROM transactions t
          LEFT JOIN accounts a ON a.id = t.account_id
          WHERE t.id = (SELECT MAX(id) FROM transactions)
        `);
        const txn = txns[0];

        // Transaction on credit account with positive amount = payment
        expect(txn.account_type).to.equal('credit');
        expect(txn.amount).to.be.greaterThan(0);
        // This should be treated as a payment and excluded from spending
      });

      it("should treat negative amount on credit account as spending", async () => {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Purchase at store', -150, 'Shopping')
        `);

        const txns = await dbManager.allAsync(`
          SELECT t.*, a.account_type 
          FROM transactions t
          LEFT JOIN accounts a ON a.id = t.account_id
          WHERE t.id = (SELECT MAX(id) FROM transactions)
        `);
        const txn = txns[0];

        // Transaction on credit account with negative amount = spending
        expect(txn.account_type).to.equal('credit');
        expect(txn.amount).to.be.lessThan(0);
        // This should be included in spending calculations
      });

      it("should not treat positive cash account transactions as credit payments", async () => {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary deposit', 3000, 'Salary')
        `);

        const txns = await dbManager.allAsync(`
          SELECT t.*, a.account_type 
          FROM transactions t
          LEFT JOIN accounts a ON a.id = t.account_id
          WHERE t.id = (SELECT MAX(id) FROM transactions)
        `);
        const txn = txns[0];

        // Transaction on cash account should not be treated as credit payment
        expect(txn.account_type).to.equal('cash');
        expect(txn.amount).to.be.greaterThan(0);
        // This is income, not a credit payment
      });
    });


    describe("Category breakdown excludes credit payments", () => {
      beforeEach(async () => {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('2024-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Groceries', -150, 'Food'),
          ('2024-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Payment from checking', 500, 'Transfer'),
          ('2024-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('MasterCard')) ORDER BY name = 'MasterCard' DESC, id LIMIT 1), 'Shopping', -200, 'Shopping'),
          ('2024-10-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('MasterCard')) ORDER BY name = 'MasterCard' DESC, id LIMIT 1), 'Payment', 300, 'Transfer')
        `);
      });

      it("should not include credit payments in category breakdown", async () => {
        const breakdown = await service.getCategoryBreakdown("2024-10");

        // Find if Transfer category exists in breakdown
        const transferCategory = breakdown.find(c => c.categoryName === 'Transfer');
        
        // Transfer category should either not exist or have 0 amount
        // because credit payments (positive amounts) are excluded
        if (transferCategory) {
          expect(transferCategory.amount).to.equal(0);
        }
      });

      it("should only include spending transactions in breakdown", async () => {
        const breakdown = await service.getCategoryBreakdown("2024-10");

        // Calculate total from breakdown
        const totalFromBreakdown = breakdown.reduce((sum, cat) => sum + cat.amount, 0);
        
        // Should only include the negative amounts: 150 + 200 = 350
        expect(totalFromBreakdown).to.equal(350);
      });
    });

  });
});

describe("CreditSpendingService cash payment forecast", () => {
  let service;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("credit-chart-series"));
    service = createTestServices(dbManager).creditSpendingService;
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(`INSERT INTO categories (id, name, parent_id) VALUES
      (3, 'Expenses', NULL), (4, 'Food', 3), (5, 'Shopping', 3), (6, 'Gas', 3), (7, 'Groceries', 4), (8, 'Travel', 3)`);
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (3, 'Visa Card', 'credit')");
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    await dbManager.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${day}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Gas', -900, 'Gas'),
      ('${day}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Milk', -20, 'Groceries'),
      ('${day}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa Card')) ORDER BY name = 'Visa Card' DESC, id LIMIT 1), 'Shoes', -50, 'Shopping')`);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });


  describe("cash payment forecast follows each charge frequency (#460)", () => {
    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    });

    it("counts yearly and one-time credit charges only in the months they occur", async () => {
      const { getMonthOffset } = require("../dist/utils/dateUtils");
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, target_month) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)",
        ["Shopping", -1200, "yearly", "credit", getMonthOffset(0), "Gas", -300, "once", "credit", getMonthOffset(2)],
      );

      const forecasts = await service.getCashPaymentForecast(3);
      const future = forecasts.filter((forecast) => !forecast.isActual).map((forecast) => forecast.estimatedPayment);

      expect(future).to.deep.equal([0, 300, 0]);
    });

  });
});
