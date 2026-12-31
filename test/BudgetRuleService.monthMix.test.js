const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("BudgetRuleService.getMonthMix", () => {
  let service;
  let dbManager;
  const month = "2025-03";

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("month-mix"));
    const services = createTestServices(dbManager);
    service = services.budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("DELETE FROM accounts");

    await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]).then((id) => service.setActiveBudgetRule(id));
    const rule = await service.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;

    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL)
    `);
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')",
    );
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (2, ${bucket("Needs")}), (3, ${bucket("Wants")})
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${month}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Rent'),
      ('${month}-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -400, 'Dining')
    `);
  });

  const addPlan = () =>
    dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type) VALUES
      ('Income', 5000, 'monthly', 'cash'),
      ('Rent', -2000, 'monthly', 'cash'),
      ('Dining', -500, 'monthly', 'cash')
    `);

  it("returns the actual ratio and no plan when nothing is planned", async () => {
    const mix = await service.getMonthMix(month);

    expect(mix.month).to.equal(month);
    expect(mix.ruleActive).to.equal(true);
    expect(mix.plan).to.equal(null);
    const needs = mix.actual.ratios.find((r) => r.categoryName === "Needs");
    expect(needs.actualPercentage).to.equal(50);
    expect(needs.targetPercentage).to.equal(50);
  });

  it("returns the plan ratio from forecasts for a past month too", async () => {
    await addPlan();

    const mix = await service.getMonthMix(month);

    const planNeeds = mix.plan.ratios.find((r) => r.categoryName === "Needs");
    expect(planNeeds.actualPercentage).to.equal(40);
    expect(mix.plan.averageIncome).to.equal(5000);
    expect(mix.actual.averageIncome).to.equal(4000);
  });

  it("hands each ratio its verdict, so the view reads it instead of judging the mix (#1723)", async () => {
    await addPlan();
    const { mixVerdict } = require("../dist/services/monthMixForecast");

    const mix = await service.getMonthMix(month);

    expect(mix.actual.verdict).to.deep.equal(mixVerdict(mix.actual.ratios));
    expect(mix.plan.verdict).to.deep.equal(mixVerdict(mix.plan.ratios));
  });

  it("labels the plan ratio Plan, as Home's Ratio card names it (#1290, #2213)", async () => {
    await addPlan();

    const mix = await service.getMonthMix(month);

    expect(mix.plan.periodLabel).to.equal("Plan");
    expect(mix.actual.periodLabel).to.equal("Actual");
  });

  it("breaks the actual and plan ratios down by category, adding up to each bucket (#1290)", async () => {
    await addPlan();

    const mix = await service.getMonthMix(month, undefined, [], { breakdowns: true });

    const actualNeeds = mix.actual.breakdown.buckets.find((b) => b.bucket === "Needs");
    expect(actualNeeds).to.include({ amount: 2000, share: 50, rest: 0 });
    expect(actualNeeds.parts).to.deep.equal([{ category: "Rent", amount: 2000 }]);
    expect(mix.actual.breakdown.total).to.equal(4000);
    const planSavings = mix.plan.breakdown.buckets.find((b) => b.bucket === "Savings");
    expect(planSavings).to.include({ amount: 2500, rest: 2500 });
    expect(mix.plan.breakdown.buckets.find((b) => b.bucket === "Wants").parts).to.deep.equal([{ category: "Dining", amount: 500 }]);
  });

  it("reads no category breakdown unless asked, so on-target callers cost no extra query (#1290)", async () => {
    await addPlan();

    const mix = await service.getMonthMix(month);

    expect(mix.actual.breakdown).to.equal(undefined);
    expect(mix.plan.breakdown).to.equal(undefined);
  });

  it("returns room to spend per spending bucket against the plan's target", async () => {
    await addPlan();

    const mix = await service.getMonthMix(month);

    expect(mix.room.map((r) => r.name)).to.deep.equal(["Needs", "Wants", "Savings"]);
    const wants = mix.room.find((r) => r.name === "Wants");
    expect(wants.target).to.equal(1500);
    expect(wants.spent).to.equal(400);
    expect(wants.left).to.equal(1100);
    expect(wants.isSavings).to.equal(false);
    expect(mix.room.find((r) => r.name === "Savings")).to.include({ target: 1000, isSavings: true });
    expect(mix.roomFromPlan).to.equal(true);
  });

  it("measures room against the actual income target when there is no plan", async () => {
    const mix = await service.getMonthMix(month);

    const needs = mix.room.find((r) => r.name === "Needs");
    expect(needs.target).to.equal(2000);
    expect(needs.left).to.equal(0);
  });

  it("falls back to actual income for room when the plan has no income", async () => {
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Rent', -2000, 'monthly', 'cash')",
    );

    const mix = await service.getMonthMix(month);

    expect(mix.room.find((r) => r.name === "Needs").target).to.equal(2000);
    expect(mix.roomFromPlan).to.equal(false);
  });

  it("offers no room when there is no income to measure against", async () => {
    await dbManager.runAsync("DELETE FROM transactions WHERE category = 'Income'");

    const mix = await service.getMonthMix(month);

    expect(mix.room).to.deep.equal([]);
  });

  it("reads without creating a rule when none is active", async () => {
    await dbManager.runAsync("UPDATE budget_rules SET is_active = 0");

    const mix = await service.getMonthMix(month);

    expect(mix).to.deep.equal({ month, actual: null, assumed: [], plan: null, room: [], roomFromPlan: false, ruleActive: false });
    expect(await service.getAllBudgetRules()).to.have.length(1);
  });

  for (const colorCode of ["red;background:url(https://x.example)", "#12345"]) {
    it(`rejects a bucket color that is not a CSS hex color: ${colorCode}`, async () => {
      let error;
      try {
        await service.createBudgetRule("Bad", "", [{ name: "Needs", percentage: 100, colorCode }]);
      } catch (err) {
        error = err;
      }
      expect(error && error.message).to.match(/color/i);
    });
  }

  it("returns neither ratio for a month with no data", async () => {
    const mix = await service.getMonthMix("2024-01");

    expect(mix.actual).to.equal(null);
    expect(mix.plan).to.equal(null);
    expect(mix.room).to.deep.equal([]);
  });

  describe("shares of income; unspent income counts as Savings (#1139)", () => {
    const other = "2025-04";
    const share = (summary, name) => summary.ratios.find((r) => r.categoryName === name).actualPercentage;
    const txn = (amount, category) =>
      dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?)",
        [`${other}-05`, amount, category],
      );

    it("puts the surplus in Savings and reports it as unassigned", async () => {
      await txn(5000, "Income");
      await txn(-2500, "Rent");
      await txn(-500, "Dining");

      const { actual } = await service.getMonthMix(other);

      expect([share(actual, "Needs"), share(actual, "Wants"), share(actual, "Savings")]).to.deep.equal([50, 10, 40]);
      expect(actual.unassignedAmount).to.equal(2000);
    });

    it("measures a deficit against total spend, so Savings never goes negative", async () => {
      await txn(2000, "Income");
      await txn(-2000, "Rent");
      await txn(-2000, "Dining");

      const { actual } = await service.getMonthMix(other);

      expect([share(actual, "Needs"), share(actual, "Wants"), share(actual, "Savings")]).to.deep.equal([50, 50, 0]);
      expect(actual.unassignedAmount).to.equal(0);
    });

    it("with no income shares spend and has nothing unassigned", async () => {
      await txn(-1000, "Rent");

      const { actual } = await service.getMonthMix(other);

      expect(share(actual, "Needs")).to.equal(100);
      expect(actual.unassignedAmount).to.equal(0);
    });

    it("with no spend counts all income as unassigned Savings", async () => {
      await txn(3000, "Income");

      const { actual } = await service.getMonthMix(other);

      expect(share(actual, "Savings")).to.equal(100);
      expect(actual.unassignedAmount).to.equal(3000);
    });

    it("uses the same rule for the plan of a future month", async () => {
      await addPlan();

      const { plan } = await service.getMonthMix("2099-01");

      expect([share(plan, "Needs"), share(plan, "Wants"), share(plan, "Savings")]).to.deep.equal([40, 10, 50]);
      expect(plan.unassignedAmount).to.equal(2500);
    });
  });

  describe("what drives a flagged gap (#1140)", () => {
    const other = "2025-04";
    const txn = (amount, category, overrideBucket = null) =>
      dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category, rule_category_override_id) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?, ?)",
        [`${other}-05`, amount, category, overrideBucket],
      );

    it("lists the categories behind the actual ratio's flagged bucket", async () => {
      await txn(4000, "Income");
      await txn(-1500, "Dining");
      await txn(-300, "Dining");
      await txn(-1000, "Rent");

      const { actual } = await service.getMonthMix(other);

      expect(actual.contributors).to.deep.equal({ bucket: "Wants", items: [{ category: "Dining", amount: 1800 }] });
    });

    it("counts a row whose bucket was set on the row under that bucket", async () => {
      const rule = await service.getActiveBudgetRule();
      const wants = rule.categories.find((c) => c.name === "Wants").id;
      await txn(4000, "Income");
      await txn(-1600, "Rent", wants);

      const { actual } = await service.getMonthMix(other);

      expect(actual.contributors).to.deep.equal({ bucket: "Wants", items: [{ category: "Rent", amount: 1600 }] });
    });

    it("lists the plan's categories for a future month", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, account_type) VALUES
        ('Income', 4000, 'monthly', 'cash'), ('Dining', -2000, 'monthly', 'cash')
      `);

      const { plan } = await service.getMonthMix("2099-01");

      expect(plan.contributors).to.deep.equal({ bucket: "Wants", items: [{ category: "Dining", amount: 2000 }] });
    });

    it("has none when nothing is flagged", async () => {
      const { actual } = await service.getMonthMix(month);

      expect(actual.contributors ?? null).to.equal(null);
    });
  });

  describe("spending with no category (#1404)", () => {
    const addUncategorized = () =>
      dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${month}-12', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Amazon', -150, 'Uncategorized'),
        ('${month}-13', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -30, NULL),
        ('${month}-14', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ATM', -20, ''),
        ('${month}-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Venmo', 40, 'Uncategorized')
      `);

    it("names it apart from the buckets; money in with no category is income, not netted (#1501)", async () => {
      await addUncategorized();

      const { actual } = await service.getMonthMix(month, undefined, [], { breakdowns: true });

      expect(actual.breakdown.uncategorized).to.equal(200);
      expect(actual.uncategorizedAmount).to.equal(200);
      expect(actual.averageIncome).to.equal(4040);
    });

    it("does not count it as income not spent: income minus all spending", async () => {
      await addUncategorized();

      const { actual } = await service.getMonthMix(month, undefined, [], { breakdowns: true });

      const savings = actual.breakdown.buckets.find((b) => b.bucket === "Savings");
      expect(savings.rest).to.equal(4040 - 2400 - 200);
      expect(actual.unassignedAmount).to.equal(1440);
      expect(actual.breakdown.total).to.equal(4040 - 200);
    });

    it("counts money in with no category as income, never as negative spending (#1501)", async () => {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('${month}-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Venmo', 40, NULL)`,
      );

      const { actual } = await service.getMonthMix(month, undefined, [], { breakdowns: true });

      expect(actual.breakdown.uncategorized).to.equal(0);
      expect(actual.unassignedAmount).to.equal(1640);
    });
  });

  describe("plan drivers (#1015)", () => {
    const yearlyTax = { forecastId: 9, month, label: "Property tax", category: "Rent", amount: 1800, frequency: "yearly" };
    const smallGift = { forecastId: 10, month, label: "Gift", category: "Dining", amount: 20, frequency: "once" };

    it("names an irregular item that is a large share of its planned bucket", async () => {
      await addPlan();

      const mix = await service.getMonthMix(month, undefined, [yearlyTax, smallGift]);

      expect(mix.planDrivers).to.deep.equal([{ ...yearlyTax, bucket: "Needs" }]);
    });

    it("names none without a plan", async () => {
      const mix = await service.getMonthMix(month, undefined, [yearlyTax]);

      expect(mix.planDrivers).to.deep.equal([]);
    });
  });
});
