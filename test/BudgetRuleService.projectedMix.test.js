const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("BudgetRuleService.getProjectedMonthEndMix", () => {
  let service;
  let reconciliationService;
  let dbManager;
  let clock;
  const month = "2025-03";

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("projected-mix"));
    const services = createTestServices(dbManager);
    service = services.budgetRuleService;
    reconciliationService = services.reconciliationService;
    clock = services.householdClockService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    clock.today = async () => `${month}-01`;
    for (const table of [
      "reconciliation_matches",
      "forecast_reviews",
      "forecast_cancellations",
      "forecast_delays",
      "transactions",
      "forecasts",
      "category_rule_mappings",
      "rule_categories",
      "budget_rules",
      "categories",
      "accounts",
    ]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }

    await service
      .createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ])
      .then((id) => service.setActiveBudgetRule(id));
    const rule = await service.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;

    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL),
      (4, 'Utilities', NULL), (5, 'Bonus', 1), (6, 'Groceries', NULL),
      (7, 'Streaming', NULL), (8, 'Gym', NULL), (9, 'Cable', NULL)
    `);
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')",
    );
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
      ('${month}-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -400, 'Dining')
    `);
  });

  const forecastId = async (category) =>
    (await dbManager.allAsync("SELECT id FROM forecasts WHERE category = ?", [category]))[0].id;

  const addPlan = async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES
      ('Rent', -2000, 'monthly', 'cash', 'transaction'),
      ('Utilities', -300, 'monthly', 'cash', 'transaction'),
      ('Bonus', 500, 'monthly', 'cash', 'transaction'),
      ('Streaming', -50, 'monthly', 'cash', 'transaction'),
      ('Gym', -40, 'monthly', 'cash', 'transaction'),
      ('Cable', -60, 'monthly', 'cash', 'transaction'),
      ('Dining', -500, 'monthly', 'cash', 'category'),
      ('Groceries', -300, 'monthly', 'cash', 'category')
    `);
    const rentTxn = (await dbManager.allAsync("SELECT id FROM transactions WHERE description = 'Rent'"))[0].id;
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')",
      [await forecastId("Rent"), rentTxn],
    );
    await dbManager.runAsync(
      "INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (?, ?)",
      [await forecastId("Streaming"), month],
    );
    await dbManager.runAsync(
      "INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (?, ?, ?)",
      [await forecastId("Gym"), month, month],
    );
    await dbManager.runAsync(
      "INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (?, ?, '2025-04')",
      [await forecastId("Cable"), month],
    );
  };

  const project = async () =>
    service.getProjectedMonthEndMix(
      month,
      await reconciliationService.getMonthlyReconciliation(month),
    );

  it("adds only the open plan items and the unspent budget remainder to the actuals", async () => {
    await addPlan();

    const projected = await project();

    expect(projected.pendingSpend).to.equal(400);
    expect(projected.summary.actualAmounts).to.deep.equal({
      needs: 2750,
      wants: 500,
      savings: 1250,
    });
    expect(projected.summary.averageIncome).to.equal(4500);
    expect(projected.summary.periodLabel).to.equal("Current");
  });

  it("counts the income the forecast leaves over as unassigned Savings, like past and future months (#1139)", async () => {
    await addPlan();

    const { summary } = await project();

    expect(summary.unassignedAmount).to.equal(1250);
    const share = (name) => summary.ratios.find((r) => r.categoryName === name).actualPercentage;
    expect(share("Savings")).to.be.closeTo((1250 / 4500) * 100, 0.01);
  });

  it("lists what drives the forecast's flagged gap: actuals plus the plan still to come (#1140)", async () => {
    await addPlan();

    const { summary } = await project();

    expect(summary.contributors).to.deep.equal({
      bucket: "Needs",
      items: [
        { category: "Rent", amount: 2000 },
        { category: "Groceries", amount: 450 },
        { category: "Utilities", amount: 300 },
      ],
    });
  });

  it("never lets an overspent category budget subtract from the projection", async () => {
    await addPlan();

    const projected = await project();

    const needs = projected.summary.actualAmounts.needs;
    expect(needs).to.equal(2000 + 450 + 300);
  });

  const pendingOf = (summary, name) => summary.ratios.find((r) => r.categoryName === name).pendingPercentage;

  it("marks each bucket's plan still to come as points of expected month-end income (#1544)", async () => {
    await addPlan();

    const { summary } = await project();

    expect(pendingOf(summary, "Needs")).to.be.closeTo((300 / 4500) * 100, 0.01);
    expect(pendingOf(summary, "Wants")).to.be.closeTo((100 / 4500) * 100, 0.01);
    expect(pendingOf(summary, "Savings")).to.be.closeTo((1250 / 4500) * 100, 0.01);
  });

  it("does not draw a paid but unmatched plan item as still to come (#1366, #1544)", async () => {
    await addPlan();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");

    const { summary } = await project();

    expect(pendingOf(summary, "Needs")).to.be.closeTo((300 / 4500) * 100, 0.01);
    const needs = summary.ratios.find((r) => r.categoryName === "Needs");
    expect(needs.actualPercentage).to.be.closeTo((2750 / 4500) * 100, 0.01);
  });

  describe("typical spending in categories with no plan (#2664)", () => {
    const addCoffee = async () => {
      const rule = await service.getActiveBudgetRule();
      const wants = rule.categories.find((c) => c.name === "Wants").id;
      await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (10, 'Coffee', NULL)");
      await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (10, ${wants})`);
      for (const [date, amount] of [["2024-12-04", -80], ["2025-01-04", -100], ["2025-02-04", -90], ["2025-02-20", -200], [`${month}-02`, -30]]) {
        const category = date === "2025-02-20" ? "Dining" : "Coffee";
        await dbManager.runAsync(
          "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 1, 'Cafe', ?, ?)",
          [date, amount, category],
        );
      }
    };

    it("adds the category's typical spending, less what the month already spent, to its bucket", async () => {
      await addPlan();
      await addCoffee();

      const projected = await project();

      expect(projected.summary.actualAmounts.wants).to.equal(500 + 30 + 60);
      expect(projected.pendingSpend).to.equal(400);
      expect(projected.typicalSpend).to.equal(60);
    });

    it("shrinks typical spending still to come with the household's days left in the month (#2673)", async () => {
      await addPlan();
      await addCoffee();
      clock.today = async () => `${month}-31`;

      const projected = await project();

      expect(projected.typicalSpend).to.equal(2.9);
      expect(projected.summary.actualAmounts.wants).to.equal(500 + 30 + 2.9);
    });

    it("labels the category's line in How it adds up with its typical spending", async () => {
      await addPlan();
      await addCoffee();
      const reconciliation = await reconciliationService.getMonthlyReconciliation(month);

      const { summary } = await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true });

      const wants = summary.breakdown.buckets.find((b) => b.bucket === "Wants");
      expect(wants.parts.find((p) => p.category === "Coffee")).to.deep.equal({ category: "Coffee", amount: 90, typical: 90 });
      expect(wants.parts.find((p) => p.category === "Dining").typical).to.equal(undefined);
    });

    it("still counts typical spending when the category's only plan is a one-off in a later month", async () => {
      await addPlan();
      await addCoffee();
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, target_month) VALUES ('Coffee', -500, 'once', 'cash', 'transaction', '2025-11')",
      );

      expect((await project()).typicalSpend).to.equal(60);
    });

    it("leaves out past spending a plan item paid, so an ended plan doesn't come back as typical", async () => {
      await addPlan();
      await addCoffee();
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, end_month) VALUES ('Coffee', -90, 'monthly', 'cash', 'transaction', '2025-02')",
      );
      const coffeePlan = (await dbManager.allAsync("SELECT id FROM forecasts WHERE category = 'Coffee'"))[0].id;
      for (const row of await dbManager.allAsync("SELECT id FROM transactions WHERE category = 'Coffee' AND date < '2025-03-01'")) {
        await dbManager.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')", [coffeePlan, row.id]);
      }

      expect((await project()).typicalSpend).to.equal(0);
    });

    const addBudget = (category, frequency, targetMonth) =>
      dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, target_month) VALUES (?, -90, ?, 'cash', 'category', ?)",
        [category, frequency, targetMonth],
      );

    it("leaves out past spending a category budget covered in its month (#2674)", async () => {
      await addPlan();
      await addCoffee();
      await addBudget("Coffee", "once", "2025-02");

      expect((await project()).typicalSpend).to.equal(30);
    });

    it("leaves out past spending a budget on a parent category covered (#2674)", async () => {
      await addPlan();
      await addCoffee();
      await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (11, 'Food', NULL)");
      await dbManager.runAsync("UPDATE categories SET parent_id = 11 WHERE id = 10");
      await addBudget("Food", "once", "2025-02");

      expect((await project()).typicalSpend).to.equal(30);
    });

    it("counts no typical spending in a category a monthly budget still covers (#2674)", async () => {
      await addPlan();
      await addCoffee();
      await addBudget("Coffee", "monthly", "2024-12");

      expect((await project()).typicalSpend).to.equal(0);
    });

    it("leaves out rows imported as history, which predate the plan (#1113)", async () => {
      await addPlan();
      await addCoffee();
      await dbManager.runAsync("UPDATE transactions SET is_history = 1 WHERE category = 'Coffee' AND date < '2025-03-01'");

      expect((await project()).typicalSpend).to.equal(0);
    });

    it("nets a month of refunds into the average instead of dropping it", async () => {
      await addPlan();
      await addCoffee();
      await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2025-01-20', 1, 'Cafe refund', 150, 'Coffee')");

      expect((await project()).typicalSpend).to.equal(10);
    });

    it("subtracts only this month's unmatched spending, the same rule the average uses", async () => {
      await addPlan();
      await addCoffee();
      const cafe = (await dbManager.allAsync(`SELECT id FROM transactions WHERE category = 'Coffee' AND date >= '${month}-01'`))[0].id;
      await dbManager.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')", [await forecastId("Gym"), cafe]);

      expect((await project()).typicalSpend).to.equal(90);
    });

    it("labels a category with the sum of its typical lines that land in one bucket", async () => {
      await addPlan();
      await addCoffee();
      const rule = await service.getActiveBudgetRule();
      const wants = rule.categories.find((c) => c.name === "Wants").id;
      await dbManager.runAsync("DELETE FROM category_rule_mappings WHERE category_id = 10");
      await dbManager.runAsync(`UPDATE transactions SET rule_category_override_id = ${wants} WHERE category = 'Coffee' AND date = '2025-01-04'`);
      const reconciliation = await reconciliationService.getMonthlyReconciliation(month);

      const { summary } = await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true });

      const coffee = summary.breakdown.buckets.find((b) => b.bucket === "Wants").parts.find((p) => p.category === "Coffee");
      expect(coffee.typical).to.equal(90);
    });

    it("leaves out a category in the Ignore bucket, which the ratio doesn't count", async () => {
      await addPlan();
      await addCoffee();
      const rule = await service.getActiveBudgetRule();
      await dbManager.runAsync("INSERT INTO rule_categories (budget_rule_id, name, percentage) VALUES (?, 'Ignore', 0)", [rule.id]);
      const id = (await dbManager.allAsync("SELECT id FROM rule_categories WHERE name = 'Ignore'"))[0].id;
      await dbManager.runAsync("UPDATE category_rule_mappings SET rule_category_id = ? WHERE category_id = 10", [id]);

      expect(await project()).to.include({ typicalSpend: 0 });
    });
  });

  it("returns null when nothing is left to come", async () => {
    expect(await project()).to.equal(null);
  });

  it("returns null when no rule is active", async () => {
    await addPlan();
    await dbManager.runAsync("UPDATE budget_rules SET is_active = false");

    expect(await project()).to.equal(null);
  });

  it("breaks the blend down by category, actuals plus plan still to come, adding up to each bucket (#1290)", async () => {
    await addPlan();

    const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
    const { summary } = await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true });
    const needs = summary.breakdown.buckets.find((b) => b.bucket === "Needs");

    expect(summary.breakdown.total).to.equal(4500);
    expect(needs.amount).to.equal(2750);
    expect(needs.parts).to.deep.equal([
      { category: "Rent", amount: 2000 },
      { category: "Groceries", amount: 450 },
      { category: "Utilities", amount: 300 },
    ]);
    expect(needs.rest).to.equal(0);
    const savings = summary.breakdown.buckets.find((b) => b.bucket === "Savings");
    expect(savings.rest).to.equal(1250);
  });

  it("does not count a paid but unmatched plan item twice (#1366)", async () => {
    await addPlan();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");

    const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
    const { summary, pendingSpend } = await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true });

    const needs = summary.breakdown.buckets.find((b) => b.bucket === "Needs");
    expect(needs.parts.find((p) => p.category === "Rent").amount).to.equal(2000);
    expect(needs.amount).to.equal(2750);
    expect(pendingSpend).to.equal(400);
  });

  const addGroceriesRefund = () =>
    dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Market refund', 200, 'Groceries')",
      [`${month}-08`],
    );
  const needsOf = (summary) => summary.breakdown.buckets.find((b) => b.bucket === "Needs");

  it("never lets a refund under a category budget raise Current above the budget (#1403)", async () => {
    await addPlan();
    await addGroceriesRefund();

    const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
    const { summary } = await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true });

    const needs = needsOf(summary);
    expect(needs.parts.find((p) => p.category === "Groceries").amount).to.equal(300);
    expect(needs.amount).to.equal(2000 + 300 + 300);
  });

  it("nets a refund inside its category in Actual, as Days does (#1403)", async () => {
    await addGroceriesRefund();

    const { actual } = await service.getMonthMix(month, undefined, [], { breakdowns: true });

    const needs = needsOf(actual);
    expect(needs.parts.find((p) => p.category === "Groceries").amount).to.equal(250);
    expect(needs.amount).to.equal(2000 + 250);
  });

  it("takes spending with no category out of income not spent, the same on Home as in Mix (#1404)", async () => {
    await addPlan();
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Amazon', -187.69, 'Uncategorized')",
      [`${month}-12`],
    );

    const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
    const mix = (await service.getProjectedMonthEndMix(month, reconciliation, { breakdowns: true })).summary;
    const home = (await service.getProjectedMonthEndMix(month, reconciliation)).summary;

    expect(mix.breakdown.uncategorized).to.equal(187.69);
    expect(mix.breakdown.buckets.find((b) => b.bucket === "Savings").rest).to.equal(1062.31);
    expect(mix.unassignedAmount).to.equal(1062.31);
    expect(home.ratios).to.deep.equal(mix.ratios);
    expect(home.unassignedAmount).to.equal(mix.unassignedAmount);
  });

  it("does not count unmatched planned income twice (#1366)", async () => {
    await addPlan();
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bonus', 500, 'Bonus')",
      [`${month}-12`],
    );

    const { summary } = await project();

    expect(summary.averageIncome).to.equal(4500);
  });
});
