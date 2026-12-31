const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #1815: Mix's breakdown, focused on one bucket, carries each category's 6-month trend and recurring part.
describe("BudgetRuleService.getMonthMix bucket drill-in (#1815)", () => {
  let service;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("bucket-drill-in"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const txn = (id, date, description, amount, category) =>
    dbManager.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (?, ?, 1, ?, ?, ?)", [id, date, description, amount, category]);

  beforeEach(async () => {
    for (const table of ["reconciliation_matches", "transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]).then((id) => service.setActiveBudgetRule(id));
    const rule = await service.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL), (4, 'Streaming', NULL)");
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ${bucket("Needs")}), (3, ${bucket("Wants")}), (4, ${bucket("Wants")})`);
    await txn(1, "2026-09-01", "Pay", 4000, "Income");
    await txn(2, "2026-09-02", "Rent", -1500, "Rent");
    await txn(3, "2026-09-05", "Dinner", -300, "Dining");
    await txn(4, "2026-09-06", "Stream", -20, "Streaming");
    await txn(5, "2026-07-08", "Dinner", -120, "Dining");
    await txn(6, "2026-03-08", "Dinner", -999, "Dining");
    await dbManager.runAsync("INSERT INTO forecasts (id, category, amount, frequency) VALUES (10, 'Streaming', -20, 'monthly'), (11, 'Dining', -300, 'once')");
    await dbManager.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (10, 4, 'manual'), (11, 3, 'manual')");
  });

  it("gives the focused bucket's categories largest first a six-month trend and their recurring part", async () => {
    const mix = await service.getMonthMix("2026-09", undefined, [], { breakdowns: true, drillIn: "wants" });
    const breakdown = mix.actual.breakdown;
    const wants = breakdown.buckets.find((bucket) => bucket.bucket === "Wants");

    expect(breakdown.focus).to.equal("wants");
    expect(wants.parts.map((part) => part.category)).to.deep.equal(["Dining", "Streaming"]);
    expect(wants.parts[0].trend.map((point) => point.amount)).to.deep.equal([0, 0, 0, 120, 0, 300]);
    expect(wants.parts[0].trend[0].month).to.equal("2026-04");
    expect(wants.parts[0].recurring).to.equal(0);
    expect(wants.parts[1].recurring).to.equal(20);
  });

  it("leaves the breakdown as it was without a drill-in", async () => {
    const mix = await service.getMonthMix("2026-09", undefined, [], { breakdowns: true });
    const wants = mix.actual.breakdown.buckets.find((bucket) => bucket.bucket === "Wants");

    expect(mix.actual.breakdown.focus).to.equal(undefined);
    expect(wants.parts[0]).to.deep.equal({ category: "Dining", amount: 300 });
  });

  // #2766: Parking sits under Automotive, so the breakdown lists Automotive with Parking inside it.
  it("rolls a subcategory up under its parent, in the drill-in too", async () => {
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (5, 'Expense', NULL)");
    await dbManager.runAsync("UPDATE categories SET parent_id = 5 WHERE id IN (2, 3, 4)");
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (6, 'Parking', 3)");
    await txn(7, "2026-09-07", "Garage", -40, "Parking");
    const [{ id: wants }] = await dbManager.allAsync("SELECT id FROM rule_categories WHERE name = 'Wants'");
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (6, ${wants})`);
    for (const options of [{ breakdowns: true }, { breakdowns: true, drillIn: "wants" }]) {
      const mix = await service.getMonthMix("2026-09", undefined, [], options);
      const group = mix.actual.breakdown.buckets.find((bucket) => bucket.bucket === "Wants").groups.find((g) => g.category === "Dining");

      expect(group.amount).to.equal(340);
      expect(group.children.map((c) => [c.category, c.amount])).to.deep.equal([["Dining", 300], ["Parking", 40]]);
    }
  });
});
