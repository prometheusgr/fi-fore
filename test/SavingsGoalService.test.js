const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2301: a goal owns one Savings plan item by reference; the plan item reconciles and counts like any other.

describe("SavingsGoalService (#2301)", () => {
  const month = "2027-01";
  let db;
  let container;
  let service;
  let forecastService;

  const forecasts = () => db.allAsync("SELECT id, category, amount, frequency, notes, target_month, end_month, account_type FROM forecasts ORDER BY id");
  const goals = () => db.allAsync("SELECT id, name, amount, target_month, account_id, forecast_id FROM savings_goals ORDER BY id");
  const input = (overrides = {}) => ({ name: "Trip to Japan", amount: 1200, target_month: "2027-12", category: "Savings", account_id: null, ...overrides });

  async function reconcile(forecastId, date, amount, { matchType = "manual", forecastMonth = null } = {}) {
    const [{ id }] = await db.allAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 1, 'To savings', ?, 'Savings') RETURNING id", [date, amount]);
    await db.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month) VALUES (?, ?, ?, ?)", [forecastId, id, matchType, forecastMonth]);
  }

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("savings-goal-service"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    service = container.get("savingsGoalService");
    forecastService = container.get("forecastService");
  });

  after(async () => {
    await db.close();
  });

  beforeEach(async () => {
    for (const table of ["savings_goals", "reconciliation_matches", "transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts"]) {
      await db.runAsync(`DELETE FROM ${table}`);
    }
    const budgetRules = container.get("budgetRuleService");
    const ruleId = await budgetRules.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await budgetRules.setActiveBudgetRule(ruleId);
    const rule = await budgetRules.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await db.runAsync("INSERT INTO categories (id, name) VALUES (1, 'Income'), (2, 'Rent'), (3, 'Savings'), (4, 'Brokerage')");
    await db.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ${bucket("Needs")}), (3, ${bucket("Savings")}), (4, ${bucket("Savings")})`,
    );
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Ally Savings', 'cash')");
  });

  it("previews the monthly amount from this month to the target month, writing nothing", async () => {
    const preview = await service.preview({ amount: 1200, target_month: "2027-12" }, month);
    expect(preview).to.deep.equal({ monthly: 100, firstMonth: "2027-01", months: 12 });
    expect(await goals()).to.deep.equal([]);
  });

  it("saving a goal creates one monthly Savings plan item for that amount, named for the goal", async () => {
    const goal = await service.create(input({ account_id: 2 }), month);

    const [item] = await forecasts();
    expect(item).to.include({
      category: "Savings",
      amount: -100,
      frequency: "monthly",
      notes: "Trip to Japan",
      target_month: "2027-01",
      end_month: "2027-12",
      account_type: "cash",
    });
    expect(await goals()).to.deep.equal([
      { id: goal.id, name: "Trip to Japan", amount: 1200, target_month: "2027-12", account_id: 2, forecast_id: item.id },
    ]);
  });

  it("refuses a category outside the Savings bucket, a target month already past, and a missing name or amount", async () => {
    for (const bad of [input({ category: "Rent" }), input({ target_month: "2026-12" }), input({ name: " " }), input({ amount: 0 }), input({ account_id: 99 })]) {
      let error;
      try {
        await service.create(bad, month);
      } catch (err) {
        error = err;
      }
      expect(error, JSON.stringify(bad)).to.have.property("statusCode", 400);
    }
    expect(await forecasts()).to.deep.equal([]);
  });

  it("offers the Savings bucket's categories, Savings first when there is one", async () => {
    expect(await service.savingsCategories()).to.deep.equal(["Savings", "Brokerage"]);
  });

  it("states saved so far from the plan item's reconciled charges, the amount left and the month reached", async () => {
    const goal = await service.create(input({ account_id: 2 }), month);
    await reconcile(goal.forecast_id, "2027-01-03", -100);
    await reconcile(goal.forecast_id, "2027-02-03", -100);

    const [progress] = await service.list("2027-02");
    expect(progress.goal.name).to.equal("Trip to Japan");
    expect(progress.accountName).to.equal("Ally Savings");
    expect(progress.progress).to.include({ saved: 200, left: 1000, monthlyPace: 100, reachedMonth: "2027-12", status: "on-pace" });
  });

  it("saved so far leaves out suggestions not yet confirmed and nets out money taken back", async () => {
    const goal = await service.create(input(), month);
    await reconcile(goal.forecast_id, "2027-01-03", -300);
    await reconcile(goal.forecast_id, "2027-01-20", 100);
    await reconcile(goal.forecast_id, "2027-01-25", -500, { matchType: "suggested" });

    const [progress] = await service.list(month);
    expect(progress.progress).to.include({ saved: 200, left: 1000 });
  });

  it("a contribution reconciled to last month's occurrence is not this month's, whatever day it posted", async () => {
    const goal = await service.create(input(), "2026-12");
    await reconcile(goal.forecast_id, "2027-01-02", -100, { forecastMonth: "2026-12" });

    const preview = await service.preview({ amount: 1200, target_month: "2027-12" }, month, goal.id);
    expect(preview.firstMonth).to.equal("2027-01");
  });

  it("a rename keeps the plan item's category even once it has left the Savings bucket", async () => {
    const goal = await service.create(input(), month);
    await db.runAsync("UPDATE forecasts SET category = 'Rent' WHERE id = ?", [goal.forecast_id]);

    await service.update(goal.id, input({ name: "Japan in spring", category: "Rent" }), month);
    const [item] = await forecasts();
    expect(item).to.include({ category: "Rent", notes: "Japan in spring" });
  });

  it("restating the amount or month changes the plan item's amount and end, from the next month to contribute", async () => {
    const goal = await service.create(input(), month);
    await reconcile(goal.forecast_id, "2027-01-03", -100);

    const restatement = await service.restatement(goal.id, input({ amount: 1500 }), month);
    expect(restatement).to.deep.include({ changes: true, from: { monthly: 100, endMonth: "2027-12" }, to: { monthly: 127.28, endMonth: "2027-12" } });

    await service.update(goal.id, input({ amount: 1500, target_month: "2027-06" }), month);
    const [item] = await forecasts();
    expect(item).to.include({ amount: -280, end_month: "2027-06", target_month: "2027-01" });
    const [stored] = await goals();
    expect(stored).to.include({ amount: 1500, target_month: "2027-06" });
  });

  it("a rename alone restates nothing", async () => {
    const goal = await service.create(input(), month);
    const restatement = await service.restatement(goal.id, input({ name: "Japan, spring" }), month);
    expect(restatement.changes).to.equal(false);
  });

  it("deleting a goal keeps its plan item, or removes it with the goal", async () => {
    const kept = await service.create(input(), month);
    const removed = await service.create(input({ name: "Car" }), month);

    await service.delete(kept.id, { keepPlanItem: true });
    await service.delete(removed.id, { keepPlanItem: false });

    expect(await goals()).to.deep.equal([]);
    expect((await forecasts()).map((f) => f.id)).to.deep.equal([kept.forecast_id]);
  });

  it("a goal whose plan item was deleted on the Plan items page says so, and an update plans it again", async () => {
    const goal = await service.create(input(), month);
    await forecastService.deleteForecastItem(goal.forecast_id);

    const [progress] = await service.list(month);
    expect(progress.progress.status).to.equal("no-plan-item");

    await service.update(goal.id, input(), month);
    const [stored] = await goals();
    expect(stored.forecast_id).to.be.a("number");
    expect((await forecasts()).length).to.equal(1);
  });

  it("the forecast ratio counts the goal's plan item in Savings", async () => {
    await forecastService.createForecastItem({ category: "Income", amount: 1000, frequency: "monthly", target_month: month });
    await forecastService.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", target_month: month });
    const repository = new (require("../dist/repositories/BudgetRuleRepository").BudgetRuleRepository)(db);
    const savings = async () =>
      (await repository.getMonthlyRuleBreakdown("2027-03", undefined, "forecast")).rule_categories.find((c) => c.rule_category_name === "Savings").actual_amount;
    expect(await savings()).to.equal(0);

    await service.create(input(), month);
    expect(await savings()).to.equal(100);
  });
});
