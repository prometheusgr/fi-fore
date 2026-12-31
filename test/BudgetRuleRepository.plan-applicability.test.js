const { expect } = require("chai");
const {
  BudgetRuleRepository,
} = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/** The plan source counts the plan items that apply to the month, not every monthly row. */
describe("BudgetRuleRepository - plan source applicability", () => {
  let repository;
  let dbManager;
  let buckets;
  const month = "2025-06";

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      `test/data/test-plan-applicability-${Date.now()}.sqlite`
    );
    repository = new BudgetRuleRepository(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("DELETE FROM accounts");

    const ruleId = await repository.createBudgetRule("50/30/20", "");
    await repository.createRuleCategory(ruleId, "Needs", 50, 0);
    await repository.createRuleCategory(ruleId, "Wants", 30, 1);
    await repository.createRuleCategory(ruleId, "Savings", 20, 2);
    await repository.setActiveBudgetRule(ruleId);
    const rule = await repository.getBudgetRuleById(ruleId);
    buckets = Object.fromEntries(
      rule.categories.map((category) => [category.name, category.id])
    );

    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Rent', NULL),
      (3, 'Dining', NULL),
      (4, 'Insurance', NULL)
    `);
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (2, ${buckets.Needs}),
      (3, ${buckets.Wants}),
      (4, ${buckets.Needs})
    `);
  });

  const breakdown = (forMonth = month, accountTypes) =>
    repository.getMonthlyRuleBreakdown(forMonth, accountTypes, "forecast");

  const amountIn = async (bucketName, forMonth = month) => {
    const result = await breakdown(forMonth);
    return result.rule_categories.find(
      (category) => category.rule_category_name === bucketName
    ).actual_amount;
  };

  const addScenario = async (isActive, startMonth, endMonth = null) => {
    await dbManager.runAsync(
      `INSERT INTO scenarios (id, name, is_active, start_month, end_month)
       VALUES (1, 'Sabbatical', ${isActive}, '${startMonth}', ${
        endMonth ? `'${endMonth}'` : "NULL"
      })`
    );
  };

  it("stops counting a monthly item after its end month", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, end_month, account_type)
      VALUES ('Rent', -2000, 'monthly', '2025-01', '2025-05', 'cash')
    `);

    expect(await amountIn("Needs")).to.equal(0);
  });

  it("keeps counting a monthly item through its end month", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, end_month, account_type)
      VALUES ('Rent', -2000, 'monthly', '2025-01', '2025-06', 'cash')
    `);

    expect(await amountIn("Needs")).to.equal(2000);
  });

  it("leaves out a monthly item in months before it starts", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('Rent', -2000, 'monthly', '2025-09', 'cash')
    `);

    expect(await amountIn("Needs")).to.equal(0);
  });

  it("counts a quarterly item only in its occurrence months", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('Insurance', -900, 'quarterly', '2025-03', 'cash')
    `);

    expect(await amountIn("Needs", "2025-05")).to.equal(0);
    expect(await amountIn("Needs", "2025-06")).to.equal(900);
  });

  it("counts a yearly item only in its anniversary month", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('Insurance', -1200, 'yearly', '2025-02', 'cash')
    `);

    expect(await amountIn("Needs")).to.equal(0);
  });

  it("counts scenario items while their scenario covers the month", async () => {
    await addScenario(true, "2025-01", "2025-12");
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type, scenario_id)
      VALUES ('Rent', -2000, 'monthly', '2025-01', 'cash', 1)
    `);

    expect(await amountIn("Needs")).to.equal(2000);
  });

  it("leaves out items from an inactive scenario", async () => {
    await addScenario(false, "2025-01", "2025-12");
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type, scenario_id)
      VALUES ('Rent', -2000, 'monthly', '2025-01', 'cash', 1)
    `);

    expect(await amountIn("Needs")).to.equal(0);
  });

  it("leaves out scenario items in months the scenario does not cover", async () => {
    await addScenario(true, "2025-08");
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type, scenario_id)
      VALUES ('Rent', -2000, 'monthly', '2025-08', 'cash', 1)
    `);

    expect(await amountIn("Needs")).to.equal(0);
  });

  it("counts only the requested account types", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('Rent', -2000, 'monthly', '2025-01', 'credit')
    `);

    expect(
      (await breakdown(month, ["cash"])).rule_categories.find(
        (category) => category.rule_category_name === "Needs"
      ).actual_amount
    ).to.equal(0);
    expect(
      (await breakdown(month, ["credit"])).rule_categories.find(
        (category) => category.rule_category_name === "Needs"
      ).actual_amount
    ).to.equal(2000);
  });

  it("counts income only from the items that apply to the month", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, end_month, account_type)
      VALUES
      ('Income', 5000, 'monthly', '2025-01', '2025-05', 'cash'),
      ('Income', 3000, 'monthly', '2025-01', NULL, 'cash')
    `);

    expect((await breakdown()).income).to.equal(3000);
  });

  it("counts a quarterly income item only in its occurrence months", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('Income', 600, 'quarterly', '2025-03', 'cash')
    `);

    expect((await breakdown("2025-05")).income).to.equal(0);
    expect((await breakdown("2025-06")).income).to.equal(600);
  });

  const addMonthlyRent = async (amount = -2000, category = "Rent") => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
      VALUES ('${category}', ${amount}, 'monthly', '2025-01', 'cash')
    `);
    const row = await dbManager.getAsync(
      `SELECT id FROM forecasts WHERE category = '${category}' ORDER BY id DESC LIMIT 1`
    );
    return row.id;
  };

  it("moves a delayed occurrence out of its month and into the one it moved to", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month)
       VALUES (${id}, '2025-06', '2025-07')`
    );

    // June loses its occurrence; July counts its own plus the delayed one.
    expect(await amountIn("Needs", "2025-06")).to.equal(0);
    expect(await amountIn("Needs", "2025-07")).to.equal(4000);
  });

  it("stops counting a cancelled occurrence", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent)
       VALUES (${id}, '2025-06', 0)`
    );

    expect(await amountIn("Needs", "2025-06")).to.equal(0);
    // The next month is untouched.
    expect(await amountIn("Needs", "2025-07")).to.equal(2000);
  });

  it("stops counting a permanent cancellation from its month onward", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent)
       VALUES (${id}, '2025-06', 1)`
    );

    expect(await amountIn("Needs", "2025-05")).to.equal(2000);
    expect(await amountIn("Needs", "2025-06")).to.equal(0);
    expect(await amountIn("Needs", "2025-07")).to.equal(0);
  });

  it("drops a delayed occurrence that was cancelled in its own month", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month)
       VALUES (${id}, '2025-06', '2025-07')`
    );
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent)
       VALUES (${id}, '2025-06', 0)`
    );

    // Cancelling the month it left drops the occurrence everywhere.
    expect(await amountIn("Needs", "2025-06")).to.equal(0);
    expect(await amountIn("Needs", "2025-07")).to.equal(2000);
  });

  it("keeps a matched-then-delayed occurrence in the month it was matched in (#1005)", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category)
       VALUES (1, '2025-06-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Landlord', -2000, 'Rent')`
    );
    await dbManager.runAsync(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month)
       VALUES (${id}, 1, 'manual', '2025-06', '2025-06')`
    );
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month)
       VALUES (${id}, '2025-06', '2025-07')`
    );

    expect(await amountIn("Needs", "2025-06")).to.equal(2000);
    expect(await amountIn("Needs", "2025-07")).to.equal(2000);
  });

  it("keeps a matched-then-cancelled occurrence in the month it was matched in (#1062)", async () => {
    const id = await addMonthlyRent();
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category)
       VALUES (1, '2025-06-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Landlord', -2000, 'Rent')`
    );
    await dbManager.runAsync(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month)
       VALUES (${id}, 1, 'manual', '2025-06', '2025-06')`
    );
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent)
       VALUES (${id}, '2025-06', 1)`
    );

    expect(await amountIn("Needs", "2025-06")).to.equal(2000);
    expect(await amountIn("Needs", "2025-07")).to.equal(0);
  });

  it("moves a delayed income occurrence too", async () => {
    const id = await addMonthlyRent(5000, "Income");
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month)
       VALUES (${id}, '2025-06', '2025-07')`
    );

    expect((await breakdown("2025-06")).income).to.equal(0);
    expect((await breakdown("2025-07")).income).to.equal(10000);
  });
});
