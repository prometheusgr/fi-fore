const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { MONTH_GAP_ROWS } = require("../dist/services/MonthlySummaryService");

describe("MonthlySummaryService.getPlanVsActual", () => {
  let services;
  let dbManager;
  const month = "2025-03";

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("plan-vs-actual"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of [
      "reconciliation_matches", "forecast_reviews", "forecast_cancellations", "forecast_delays",
      "transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules",
      "categories", "accounts",
    ]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const { budgetRuleService } = services;
    await budgetRuleService
      .createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ])
      .then((id) => budgetRuleService.setActiveBudgetRule(id));
    const rule = await budgetRuleService.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL), (4, 'Utilities', NULL),
      (5, 'Bonus', 1), (6, 'Groceries', NULL), (7, 'Streaming', NULL), (8, 'Gym', NULL), (9, 'Cable', NULL)
    `);
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (2, ${bucket("Needs")}), (4, ${bucket("Needs")}), (6, ${bucket("Needs")}),
      (3, ${bucket("Wants")}), (7, ${bucket("Wants")}), (8, ${bucket("Wants")}), (9, ${bucket("Wants")})
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${month}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Rent'),
      ('${month}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Market', -450, 'Groceries'),
      ('${month}-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -400, 'Dining'),
      ('${month}-11', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Stream', -70, 'Streaming'),
      ('${month}-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gym', -40, 'Gym'),
      ('${month}-13', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Cable', -20, 'Cable')
    `);
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES
      ('Rent', -2000, 'monthly', 'cash', 'transaction'),
      ('Utilities', -300, 'monthly', 'cash', 'transaction'),
      ('Bonus', 500, 'monthly', 'cash', 'transaction'),
      ('Streaming', -50, 'monthly', 'cash', 'transaction'),
      ('Cable', -60, 'monthly', 'cash', 'transaction'),
      ('Dining', -500, 'monthly', 'cash', 'category'),
      ('Groceries', -300, 'monthly', 'cash', 'category')
    `);
    const id = async (category) =>
      (await dbManager.allAsync("SELECT id FROM forecasts WHERE category = ?", [category]))[0].id;
    const rentTxn = (await dbManager.allAsync("SELECT id FROM transactions WHERE description = 'Rent'"))[0].id;
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')",
      [await id("Rent"), rentTxn],
    );
    await dbManager.runAsync(
      "INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (?, ?)",
      [await id("Streaming"), month],
    );
    await dbManager.runAsync(
      "INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (?, ?, '2025-04')",
      [await id("Cable"), month],
    );
  });

  const load = async () => {
    const { reconciliationService, monthlySummaryService } = services;
    const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
    const categories = await reconciliationService.getCategoryReconciliation(month, undefined, reconciliation);
    return monthlySummaryService.getPlanVsActual(month, reconciliation, categories);
  };

  it("keeps the gap rows to MONTH_GAP_ROWS, largest absolute gap first", async () => {
    const result = await load();

    expect(MONTH_GAP_ROWS).to.equal(5);
    expect(result.gaps.map((g) => g.category)).to.deep.equal(["Utilities", "Groceries", "Dining", "Streaming", "Gym"]);
  });

  it("gap is actual minus planned, in spending terms", async () => {
    const byName = Object.fromEntries((await load()).gaps.map((g) => [g.category, g]));

    expect(byName.Groceries).to.include({ planned: 300, actual: 450, gap: 150, unplanned: false });
    expect(byName.Dining).to.include({ planned: 500, actual: 400, gap: -100 });
    expect(byName.Utilities).to.include({ planned: 300, actual: 0, gap: -300 });
  });

  it("treats cancelled and delayed items as no plan and lists the spending as unplanned", async () => {
    const byName = Object.fromEntries((await load()).gaps.map((g) => [g.category, g]));

    expect(byName.Streaming).to.include({ planned: 0, actual: 70, gap: 70, unplanned: true });
    expect(byName.Gym).to.include({ planned: 0, actual: 40, unplanned: true });
  });

  it("leaves matched items with no gap out of the list", async () => {
    const names = (await load()).gaps.map((g) => g.category);

    expect(names).not.to.include("Rent");
    expect(names).not.to.include("Cable");
  });

  it("totals income, spending and net as plan, actual and gap", async () => {
    const { income, spending, net } = await load();

    expect(income).to.deep.equal({ planned: 500, actual: 4000, gap: 3500 });
    expect(spending).to.deep.equal({ planned: 3100, actual: 2980, gap: -120 });
    expect(net).to.deep.equal({ planned: -2600, actual: 1020, gap: 3620 });
  });

  it("uses the same planned and actual ratios as Mix", async () => {
    const result = await load();
    const mix = await services.budgetRuleService.getMonthMix(month);

    expect(result.ratios.planned).to.deep.equal(mix.plan);
    expect(result.ratios.actual).to.deep.equal(mix.actual);
  });

  it("reports an empty month with no totals to show", async () => {
    const { reconciliationService, monthlySummaryService } = services;
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts");
    const reconciliation = await reconciliationService.getMonthlyReconciliation("2020-01");
    const result = await monthlySummaryService.getPlanVsActual("2020-01", reconciliation, []);

    expect(result.hasData).to.equal(false);
    expect(result.gaps).to.deep.equal([]);
  });

  describe("phase and zero (#1049)", () => {
    const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
    const phaseOf = async (target) => {
      const { reconciliationService, monthlySummaryService } = services;
      const reconciliation = await reconciliationService.getMonthlyReconciliation(target);
      return monthlySummaryService.getPlanVsActual(target, reconciliation, []);
    };

    it("tells a past, current and future month apart", async () => {
      const current = getCurrentMonth();

      expect((await phaseOf(addMonths(current, -1))).phase).to.equal("past");
      expect((await phaseOf(current)).phase).to.equal("current");
      expect((await phaseOf(addMonths(current, 1))).phase).to.equal("future");
    });

    it("never carries a negative zero", async () => {
      const { income, spending, net } = await phaseOf("2020-01");

      for (const row of [income, spending, net]) {
        for (const value of [row.planned, row.actual, row.gap]) {
          expect(Object.is(value, -0)).to.equal(false);
        }
      }
    });
  });
});
