const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("BudgetRuleService.getYearMix (#500)", () => {
  let service;
  let dbManager;
  const year = 2025;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("year-mix"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of [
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

    await dbManager.runAsync(
      "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL)",
    );
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')",
    );
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ${bucket("Needs")}), (3, ${bucket("Wants")})`,
    );
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${year}-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${year}-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Rent'),
      ('${year}-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -400, 'Dining'),
      ('${year}-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${year}-02-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Rent'),
      ('${year}-02-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -800, 'Dining')
    `);
  });

  const addPlan = () =>
    dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type) VALUES
      ('Income', 5000, 'monthly', 'cash'),
      ('Rent', -2000, 'monthly', 'cash'),
      ('Dining', -500, 'monthly', 'cash')
    `);

  const ratio = (summary, name) => summary.ratios.find((r) => r.categoryName === name);

  it("sums the months' actual income and bucket spend into one ratio", async () => {
    const mix = await service.getYearMix(year);

    expect(mix.year).to.equal(year);
    expect(mix.ruleActive).to.equal(true);
    expect(mix.actual.averageIncome).to.equal(8000);
    expect(mix.actual.actualAmounts).to.deep.equal({ needs: 4000, wants: 1200, savings: 2800 });
    expect(ratio(mix.actual, "Needs").actualPercentage).to.equal(50);
    expect(ratio(mix.actual, "Wants").actualPercentage).to.equal(15);
    expect(ratio(mix.actual, "Savings").actualPercentage).to.equal(35);
  });

  it("has no plan when nothing is planned", async () => {
    expect((await service.getYearMix(year)).plan).to.equal(null);
  });

  it("sums the plan over all twelve months", async () => {
    await addPlan();

    const mix = await service.getYearMix(year);

    expect(mix.plan.averageIncome).to.equal(60000);
    expect(mix.plan.actualAmounts.needs).to.equal(24000);
    expect(ratio(mix.plan, "Needs").actualPercentage).to.equal(40);
  });

  it("measures room to spend over the year against the plan's targets", async () => {
    await addPlan();

    const mix = await service.getYearMix(year);

    const wants = mix.room.find((r) => r.name === "Wants");
    expect(wants.target).to.equal(18000);
    expect(wants.spent).to.equal(1200);
    expect(wants.left).to.equal(16800);
    expect(mix.roomFromPlan).to.equal(true);
  });

  it("has no actual for a year with no transactions", async () => {
    const mix = await service.getYearMix(2030);

    expect(mix.actual).to.equal(null);
    expect(mix.room).to.deep.equal([]);
  });

  it("reads without creating a rule when none is active", async () => {
    await dbManager.runAsync("UPDATE budget_rules SET is_active = 0");

    const mix = await service.getYearMix(year);

    expect(mix).to.deep.equal({ year, actual: null, assumed: [], plan: null, room: [], roomFromPlan: false, ruleActive: false });
  });
});
