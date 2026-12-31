// #2556: a charge counts toward its nearest budget; a parent's own budget covers what no nearer one holds.
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("Nested budgets: nearest budget wins (#2556)", () => {
  let dbManager;
  let services;

  const insertForecasts = (values) =>
    dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES ${values}`,
    );

  const insertTransactions = (values) =>
    dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category)
       SELECT v.column1, v.column2, (SELECT id FROM accounts ORDER BY id LIMIT 1), v.column3, v.column4, v.column5
       FROM (VALUES ${values}) v`,
    );

  const aggregationFor = (reconciliation, category) =>
    reconciliation.category_forecast_aggregations.find((agg) => agg.forecast.category === category);

  const idsOf = (agg) => agg.transactions.map((t) => t.transaction_id).sort((a, b) => a - b);

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("nested-budgets"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')`);
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Groceries', 4),
      (6, 'Dining', 4),
      (7, 'Snacks', 5)
    `);
    await insertTransactions(`
      (1, '${MONTH}-05', 'Vons', -120, 'Groceries'),
      (2, '${MONTH}-06', 'Cafe', -40, 'Dining'),
      (3, '${MONTH}-07', 'Food truck', -10, 'Food'),
      (4, '${MONTH}-08', 'Chips', -5, 'Snacks')
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("counts a Groceries charge toward the Groceries budget only", async () => {
    await insertForecasts(`
      (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
      (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
    `);

    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);

    expect(idsOf(aggregationFor(reconciliation, "Groceries"))).to.deep.equal([1, 4]);
    expect(idsOf(aggregationFor(reconciliation, "Food"))).to.deep.equal([2, 3]);
    expect(aggregationFor(reconciliation, "Food").actualTotal).to.equal(-50);
  });

  it("counts a charge toward its nearest ancestor with a budget", async () => {
    await insertForecasts(`
      (1, 'Expenses', -2000, 'monthly', '${MONTH}', 'category'),
      (2, 'Food', -400, 'monthly', '${MONTH}', 'category')
    `);

    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);

    expect(idsOf(aggregationFor(reconciliation, "Food"))).to.deep.equal([1, 2, 3, 4]);
    expect(idsOf(aggregationFor(reconciliation, "Expenses"))).to.deep.equal([]);
  });

  it("sends a delayed budget's charges to the next ancestor up", async () => {
    await insertForecasts(`
      (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
      (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
    `);
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (2, '${MONTH}', '2025-03')`,
    );

    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);

    expect(idsOf(aggregationFor(reconciliation, "Food"))).to.deep.equal([1, 2, 3, 4]);
  });

  it("sends a cancelled budget's charges to the next ancestor up", async () => {
    await insertForecasts(`
      (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
      (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
    `);
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (2, '${MONTH}')`,
    );

    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);

    expect(idsOf(aggregationFor(reconciliation, "Food"))).to.deep.equal([1, 2, 3, 4]);
  });

  it("keeps every covered charge In budget and out of Needs review", async () => {
    await insertForecasts(`
      (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
      (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
    `);

    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);
    const categories = await services.reconciliationService.getCategoryReconciliation(MONTH);
    const statuses = [];
    const walk = (nodes) =>
      nodes.forEach((node) => {
        (node.transactions ?? []).forEach((t) => statuses.push([t.transaction_id, t.status]));
        walk(node.children ?? []);
      });
    walk(categories);

    expect(reconciliation.unmatched_transactions).to.deep.equal([]);
    expect(statuses.sort((a, b) => a[0] - b[0])).to.deep.equal([
      [1, "covered"],
      [2, "covered"],
      [3, "covered"],
      [4, "covered"],
    ]);
  });

  describe("Days › Categories", () => {
    const find = (nodes, name) => {
      for (const node of nodes) {
        if (node.category === name) return node;
        const found = find(node.children ?? [], name);
        if (found) return found;
      }
      return null;
    };

    it("names the subcategories that hold their own budget on the parent's budget", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);

      const categories = await services.reconciliationService.getCategoryReconciliation(MONTH);

      expect(find(categories, "Food").budget.held_elsewhere).to.deep.equal(["Groceries"]);
      expect(find(categories, "Groceries").budget).to.not.have.property("held_elsewhere");
    });

    it("leaves the parent's budget plain when no subcategory budget is in effect", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);
      await dbManager.runAsync(
        `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (2, '${MONTH}')`,
      );

      const categories = await services.reconciliationService.getCategoryReconciliation(MONTH);

      expect(find(categories, "Food").budget).to.not.have.property("held_elsewhere");
    });

    it("adds the parent row's plan and spent from its parts, each budget once", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);

      const categories = await services.reconciliationService.getCategoryReconciliation(MONTH);
      const food = find(categories, "Food");
      const groceries = find(categories, "Groceries");

      expect(food.forecasted_total).to.equal(-1000);
      expect(food.actual_total).to.equal(-175);
      expect(groceries.forecasted_total).to.equal(-600);
      expect(groceries.actual_total).to.equal(-125);
    });
  });

  describe("budget dialog", () => {
    it("says what a parent's own budget covers beside a subcategory budget", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);

      const nesting = await services.categoryBudgetService.getNesting("Food", MONTH);

      expect(nesting.heldElsewhere).to.deep.equal(["Groceries"]);
      expect(nesting.covers).to.deep.equal(["Dining", "Food itself"]);
      expect(nesting.parent).to.equal(undefined);
    });

    it("names the subcategory budgets for a parent that has none of its own yet", async () => {
      await insertForecasts(`(2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);

      const nesting = await services.categoryBudgetService.getNesting("Food", MONTH);

      expect(nesting.heldElsewhere).to.deep.equal(["Groceries"]);
    });

    it("names the nearest parent budget a new subcategory budget would come out of", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '${MONTH}', 'category')`);

      const nesting = await services.categoryBudgetService.getNesting("Dining", MONTH);

      expect(nesting.heldElsewhere).to.deep.equal([]);
      expect(nesting.parent).to.deep.equal({ category: "Food", forecastId: 1, amount: 400, frequency: "monthly" });
    });

    it("suggests a parent's amount from its spending, leaving out subcategories with their own budget", async () => {
      await insertForecasts(`(2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')`);
      const { heldElsewhere } = await services.categoryBudgetService.getNesting("Food", MONTH);

      const seed = await services.categoryBudgetService.getSeed("Food", MONTH, undefined, heldElsewhere);

      expect(seed).to.deep.equal({ amount: 50, source: "this-month" });
    });

    it("keeps the parent's own budget when asked to", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '2024-11', 'category')`);

      await services.categoryBudgetService.setBudget(MONTH, { category: "Dining", amount: 150 });

      expect((await services.forecastService.getForecastItem(1)).amount).to.equal(-400);
    });

    it("lowers the parent's own budget by the new amount from the month on", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '2024-11', 'category')`);

      await services.categoryBudgetService.setBudget(MONTH, { category: "Dining", amount: 150, lowerParent: true });

      const forecast = async (month) =>
        (await services.forecastService.getMonthlyForecast(month)).expenses.items
          .filter((f) => f.category === "Food")
          .map((f) => f.amount);
      expect(await forecast(MONTH)).to.deep.equal([-250]);
      expect(await forecast("2024-12")).to.deep.equal([-400]);
    });

    it("refuses to lower the parent's budget to zero or below, creating nothing", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '${MONTH}', 'category')`);

      let error;
      try {
        await services.categoryBudgetService.setBudget(MONTH, { category: "Dining", amount: 400, lowerParent: true });
      } catch (err) {
        error = err;
      }

      expect(error).to.have.property("statusCode", 400);
      const items = (await services.forecastService.getMonthlyForecast(MONTH)).expenses.items;
      expect(items.map((f) => [f.category, f.amount])).to.deep.equal([["Food", -400]]);
    });

    it("saves nothing when the parent's budget can't be lowered", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '2024-11', 'category')`);
      await dbManager.runAsync(
        `INSERT INTO savings_goals (id, name, amount, target_month, forecast_id) VALUES (1, 'Trip', 1000, '2025-12', 1)`,
      );

      let error;
      try {
        await services.categoryBudgetService.setBudget(MONTH, { category: "Dining", amount: 150, lowerParent: true });
      } catch (err) {
        error = err;
      }

      expect(error).to.have.property("statusCode", 409);
      const rows = await dbManager.allAsync("SELECT category, amount FROM forecasts ORDER BY id");
      expect(rows).to.deep.equal([{ category: "Food", amount: -400 }]);
    });

    it("offers no parent choice under a parent budget that isn't monthly", async () => {
      await insertForecasts(`(1, 'Food', -1200, 'quarterly', '${MONTH}', 'category')`);

      expect((await services.categoryBudgetService.getNesting("Dining", MONTH)).parent).to.equal(undefined);
    });

    it("refuses to lower a parent budget of another frequency", async () => {
      await insertForecasts(`(1, 'Food', -400, 'monthly', '${MONTH}', 'category')`);

      let error;
      try {
        await services.categoryBudgetService.setBudget(MONTH, {
          category: "Dining",
          amount: 150,
          frequency: "quarterly",
          lowerParent: true,
        });
      } catch (err) {
        error = err;
      }

      expect(error).to.have.property("statusCode", 400);
      expect(error.message).to.include("monthly");
    });
  });

  describe("Plan items", () => {
    const linesOf = async () => {
      const container = ServiceContainer.forDatabase(dbManager);
      container.override("householdClockService", { today: async () => `${MONTH}-15`, currentMonth: async () => MONTH });
      const page = await container.get("planItemsPageService").getPage({ month: MONTH, includeWhatIf: false, filters: {} });
      return new Map(page.lines.map((line) => [line.item.category, line.label]));
    };

    it("labels a parent's own budget <Parent>, other beside a subcategory budget", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);

      const labels = await linesOf();

      expect(labels.get("Food")).to.equal("Food, other");
      expect(labels.get("Groceries")).to.equal(undefined);
    });

    it("leaves what-if lines their own name", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);
      const scenario = await services.scenarioService.createScenario("Trim food", undefined, true, MONTH);
      await dbManager.runAsync(
        `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type, scenario_id) VALUES (3, 'Food', -300, 'monthly', '${MONTH}', 'category', ?)`,
        [scenario.id],
      );
      const container = ServiceContainer.forDatabase(dbManager);
      container.override("householdClockService", { today: async () => `${MONTH}-15`, currentMonth: async () => MONTH });
      const page = await container.get("planItemsPageService").getPage({ month: MONTH, includeWhatIf: true, filters: {} });

      expect(page.lines.find((line) => line.item.id === 3).label).to.equal(undefined);
    });

    it("keeps the plain name when the subcategory budget is cancelled that month", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);
      await dbManager.runAsync(
        `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (2, '${MONTH}')`,
      );

      expect((await linesOf()).get("Food")).to.equal(undefined);
    });
  });

  describe("plan totals (regression)", () => {
    const { cashForecastFromRows, cashStatusPlanRows } = require("../dist/utils/accountBalances");

    it("counts each budget once in the Month, cash and ratio plan totals", async () => {
      await insertForecasts(`
        (1, 'Food', -400, 'monthly', '${MONTH}', 'category'),
        (2, 'Groceries', -600, 'monthly', '${MONTH}', 'category')
      `);
      const rule = await services.budgetRuleService.ensureDefaultRuleExists();
      const needs = rule.categories.find((c) => c.name === "Needs").id;
      await services.budgetRuleService.setCategoryBucket(4, needs);
      await services.budgetRuleService.setCategoryBucket(5, needs);

      const forecast = await services.forecastService.getMonthlyForecast(MONTH);
      const reconciliation = await services.reconciliationService.getMonthlyReconciliation(MONTH);
      const cash = cashForecastFromRows(MONTH, cashStatusPlanRows(MONTH, forecast, reconciliation), MONTH);
      const ratio = await services.budgetRuleService.getPlanBucketSpend(MONTH);

      expect(forecast.expenses.total).to.equal(-1000);
      expect(cash.expenseTotal).to.equal(-1000);
      expect(ratio.reduce((sum, row) => sum + row.amount, 0)).to.equal(1000);
    });
  });
});
