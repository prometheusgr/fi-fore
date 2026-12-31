/**
 * #1093: set, edit and remove a category budget from Days, seeded from spending.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-04";

describe("CategoryBudgetService (#1093)", () => {
  let dbManager;
  let services;
  let budgets;

  const find = (categories, name) => {
    for (const cat of categories) {
      if (cat.category === name) return cat;
      const found = cat.children && find(cat.children, name);
      if (found) return found;
    }
    return null;
  };

  const insertTransactions = (values) =>
    dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       SELECT v.column1, v.column2, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(v.column3)) ORDER BY id LIMIT 1),
         v.column4, v.column5, v.column6, v.column7
       FROM (VALUES ${values}) v`,
    );

  const openIds = async () =>
    (await services.reconciliationService.getMonthlyReconciliation(MONTH)).unmatched_transactions.map(
      (t) => t.transaction_id,
    );

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-budget-service"));
    services = createTestServices(dbManager);
    budgets = services.categoryBudgetService;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM transactions WHERE id > 0");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Groceries', 4),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  describe("seed", () => {
    it("is this month's spending across the category and its children", async () => {
      await insertTransactions(`
        (1, '${MONTH}-03', 'Checking', 'Market', -80, 'Groceries', 0),
        (2, '${MONTH}-09', 'Checking', 'Diner', -20.5, 'Restaurants', 0),
        (3, '2025-03-09', 'Checking', 'Diner', -999, 'Restaurants', 0)
      `);

      expect(await budgets.getSeed("Food", MONTH)).to.deep.equal({
        amount: 100.5,
        source: "this-month",
      });
    });

    it("falls back to the average of the three months before", async () => {
      await insertTransactions(`
        (1, '2025-01-03', 'Checking', 'Market', -90, 'Groceries', 0),
        (2, '2025-02-03', 'Checking', 'Market', -60, 'Groceries', 0),
        (3, '2025-03-03', 'Checking', 'Market', -150, 'Groceries', 0),
        (4, '2024-12-03', 'Checking', 'Market', -3000, 'Groceries', 0),
        (5, '2025-05-03', 'Checking', 'Market', -3000, 'Groceries', 0)
      `);

      expect(await budgets.getSeed("Groceries", MONTH)).to.deep.equal({
        amount: 100,
        source: "average",
      });
    });

    it("is empty with no spending", async () => {
      expect(await budgets.getSeed("Groceries", MONTH)).to.deep.equal({
        amount: null,
        source: "none",
      });
    });

    it("counts only the account types in view and skips transfer legs", async () => {
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type) VALUES
        (91, 'Checking', 'cash'), (92, 'Visa', 'credit')
      `);
      await dbManager.runAsync(
        "INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (71, 91, 92)",
      );
      await insertTransactions(`
        (1, '${MONTH}-03', 'Checking', 'Market', -40, 'Groceries', 0),
        (2, '${MONTH}-04', 'Visa', 'Market', -500, 'Groceries', 0),
        (3, '${MONTH}-05', 'Checking', 'Moved', -700, 'Groceries', 0)
      `);
      await dbManager.runAsync("UPDATE transactions SET transfer_id = 71 WHERE id = 3");

      expect(await budgets.getSeed("Groceries", MONTH, ["cash"])).to.deep.equal({
        amount: 40,
        source: "this-month",
      });
    });
  });

  describe("setBudget", () => {
    it("creates a monthly category forecast from the month, stored as spending", async () => {
      const item = await budgets.setBudget(MONTH, { category: "Groceries", amount: 412.5 });

      expect(item).to.include({
        category: "Groceries",
        amount: -412.5,
        frequency: "monthly",
        forecast_type: "category",
        target_month: MONTH,
      });
    });

    it("covers the category's open transactions so they leave Needs Review", async () => {
      await insertTransactions(`(1, '${MONTH}-03', 'Checking', 'Market', -80, 'Groceries', 0)`);
      expect(await openIds()).to.include(1);

      await budgets.setBudget(MONTH, { category: "Groceries", amount: 600 });

      expect(await openIds()).to.not.include(1);
      const groceries = find(
        await services.reconciliationService.getCategoryReconciliation(MONTH),
        "Groceries",
      );
      expect(groceries.transactions.map((t) => t.status)).to.deep.equal(["covered"]);
      expect(groceries.open_count).to.equal(0);
    });

    it("refuses a second budget for a category that already has one in effect this month", async () => {
      await budgets.setBudget("2025-01", { category: "Groceries", amount: 600 });

      let failure;
      try {
        await budgets.setBudget(MONTH, { category: "Groceries", amount: 300 });
      } catch (err) {
        failure = err;
      }
      expect(failure).to.have.property("statusCode", 409);
    });

    it("rejects an amount that is not above zero", async () => {
      for (const amount of [0, -5, NaN]) {
        let failure;
        try {
          await budgets.setBudget(MONTH, { category: "Groceries", amount });
        } catch (err) {
          failure = err;
        }
        expect(failure, String(amount)).to.have.property("statusCode", 400);
      }
    });
  });

  describe("updateBudget", () => {
    it("changes amount, frequency and notes and keeps the start month", async () => {
      const created = await budgets.setBudget(MONTH, { category: "Groceries", amount: 600 });

      const updated = await budgets.updateBudget(created.id, {
        amount: 650,
        frequency: "quarterly",
        notes: "Bigger family",
      });

      expect(updated).to.include({
        id: created.id,
        category: "Groceries",
        amount: -650,
        frequency: "quarterly",
        notes: "Bigger family",
        forecast_type: "category",
        target_month: MONTH,
      });
    });

    it("keeps the frequency when an update leaves it out", async () => {
      const created = await budgets.setBudget(MONTH, {
        category: "Groceries",
        amount: 600,
        frequency: "yearly",
      });

      const updated = await budgets.updateBudget(created.id, { amount: 300 });

      expect(updated.frequency).to.equal("yearly");
    });

    it("refuses a forecast that is not a category budget", async () => {
      const rent = await services.forecastService.createForecastItem(
        { category: "Groceries", amount: -100, frequency: "monthly", target_month: MONTH, forecast_type: "transaction" },
      );
      let failure;
      try {
        await budgets.updateBudget(rent.id, { amount: 50 });
      } catch (err) {
        failure = err;
      }
      expect(failure).to.have.property("statusCode", 404);
    });
  });

  describe("removeBudget", () => {
    it("still reports the removal when counting the re-opened charges fails", async () => {
      const { CategoryBudgetService } = require("../dist/services/CategoryBudgetService");
      const failing = new CategoryBudgetService(
        services.forecastService,
        services.categoryService,
        new (require("../dist/repositories/TransactionRepository").TransactionRepository)(dbManager),
        { getMonthlyReconciliation: async () => { throw new Error("boom"); } },
        new (require("../dist/repositories/RemovedForecastRepository").RemovedForecastRepository)(dbManager),
      );
      const created = await budgets.setBudget(MONTH, { category: "Groceries", amount: 600 });

      const { item, reopened } = await failing.removeBudget(created.id, MONTH);

      expect(item.id).to.equal(created.id);
      expect(reopened).to.equal(null);
    });

    it("deletes the budget, re-opens its transactions and says how many", async () => {
      await insertTransactions(`
        (1, '${MONTH}-03', 'Checking', 'Market', -80, 'Groceries', 0),
        (2, '${MONTH}-04', 'Checking', 'Market', -20, 'Groceries', 1)
      `);
      const created = await budgets.setBudget(MONTH, { category: "Groceries", amount: 600 });

      const { item, reopened } = await budgets.removeBudget(created.id, MONTH);

      expect(item).to.include({ id: created.id, category: "Groceries", amount: -600 });
      expect(reopened).to.equal(1);
      expect(await services.forecastService.getForecastItem(created.id)).to.equal(null);
      expect(await openIds()).to.include(1);
    });
  });

  describe("restoreBudget (#1241)", () => {
    const LINKED = [
      ["reconciliation_matches", "forecast_item_id"],
      ["forecast_delays", "forecast_id"],
      ["forecast_cancellations", "forecast_id"],
      ["forecast_reviews", "forecast_id"],
    ];

    const linkedRows = async (id) => {
      const rows = {};
      for (const [table, key] of LINKED) {
        rows[table] = await dbManager.allAsync(`SELECT * FROM ${table} WHERE ${key} = ? ORDER BY id`, [id]);
      }
      return rows;
    };

    const expectConflict = async (promise, message) => {
      try {
        await promise;
      } catch (err) {
        expect(err.name).to.equal("ConflictError");
        if (message) expect(err.message).to.include(message);
        return;
      }
      expect.fail("restore should be refused");
    };

    const budgetWithLinks = async () => {
      await insertTransactions(`(1, '${MONTH}-03', 'Checking', 'Market', -80, 'Groceries', 0)`);
      const created = await budgets.setBudget(MONTH, { category: "Groceries", amount: 600, notes: "weekly shop" });
      await dbManager.runAsync(
        `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month)
         VALUES (?, 1, 'manual', ?, ?)`,
        [created.id, MONTH, MONTH],
      );
      await dbManager.runAsync(
        "INSERT INTO forecast_delays (forecast_id, from_month, to_month, reason) VALUES (?, '2025-06', '2025-07', 'trip')",
        [created.id],
      );
      await dbManager.runAsync(
        "INSERT INTO forecast_cancellations (forecast_id, cancelled_month, reason) VALUES (?, '2025-08', 'away')",
        [created.id],
      );
      await dbManager.runAsync(
        "INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (?, ?, ?)",
        [created.id, MONTH, MONTH],
      );
      return created;
    };

    it("brings back the same budget with its matches, delays, cancellations and reviews", async () => {
      const created = await budgetWithLinks();
      const before = await dbManager.getAsync("SELECT * FROM forecasts WHERE id = ?", [created.id]);
      const links = await linkedRows(created.id);
      expect(Object.values(links).every((rows) => rows.length === 1)).to.equal(true);

      await budgets.removeBudget(created.id, MONTH);
      expect(Object.values(await linkedRows(created.id)).flat()).to.deep.equal([]);

      const { item } = await budgets.restoreBudget(created.id, MONTH);

      expect(item).to.include({ id: created.id, category: "Groceries", amount: -600, notes: "weekly shop" });
      expect(await dbManager.getAsync("SELECT * FROM forecasts WHERE id = ?", [created.id])).to.deep.equal(before);
      expect(await linkedRows(created.id)).to.deep.equal(links);
    });

    it("restores each removal once", async () => {
      const created = await budgetWithLinks();
      await budgets.removeBudget(created.id, MONTH);
      await budgets.restoreBudget(created.id, MONTH);
      await budgets.removeBudget(created.id, MONTH);
      await budgets.restoreBudget(created.id, MONTH);

      await expectConflict(budgets.restoreBudget(created.id, MONTH), "can no longer be restored");
    });

    it("refuses, restoring nothing, when the category got a new budget meanwhile", async () => {
      const created = await budgetWithLinks();
      await budgets.removeBudget(created.id, MONTH);
      const replacement = await budgets.setBudget(MONTH, { category: "Groceries", amount: 400 });

      await expectConflict(budgets.restoreBudget(created.id, MONTH), "Groceries has a new budget since");
      const ids = (await dbManager.allAsync("SELECT id FROM forecasts WHERE forecast_type = 'category'")).map((r) => r.id);
      expect(ids).to.deep.equal([replacement.id]);
    });

    it("refuses, restoring nothing, when a matched charge was matched elsewhere meanwhile", async () => {
      const created = await budgetWithLinks();
      await budgets.removeBudget(created.id, MONTH);
      await dbManager.runAsync(
        "INSERT INTO forecasts (id, category, amount, frequency, forecast_type) VALUES (900, 'Groceries', -80, 'monthly', 'transaction')",
      );
      await dbManager.runAsync(
        "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (900, 1, 'manual')",
      );

      await expectConflict(budgets.restoreBudget(created.id, MONTH));
      expect(await services.forecastService.getForecastItem(created.id)).to.equal(null);
      expect(Object.values(await linkedRows(created.id)).flat()).to.deep.equal([]);
    });

    it("refuses when another forecast took the removed budget's id", async () => {
      const created = await budgetWithLinks();
      await budgets.removeBudget(created.id, MONTH);
      await dbManager.runAsync(
        "INSERT INTO forecasts (id, category, amount, frequency, forecast_type) VALUES (?, 'Restaurants', -50, 'monthly', 'transaction')",
        [created.id],
      );

      await expectConflict(budgets.restoreBudget(created.id, MONTH));
      expect(await dbManager.getAsync("SELECT category FROM forecasts WHERE id = ?", [created.id])).to.deep.equal({
        category: "Restaurants",
      });
    });
  });
});
