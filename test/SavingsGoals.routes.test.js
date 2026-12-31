const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2301: the Savings goals page under Plan items, in the request's household.

describe("savings goal routes (#2301)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let app;
  const target = addMonths(getCurrentMonth(), 11);

  const goals = (db) => db.allAsync("SELECT id, name, amount, target_month, forecast_id FROM savings_goals ORDER BY id");
  const forecasts = (db) => db.allAsync("SELECT id, amount, end_month FROM forecasts ORDER BY id");
  const form = (overrides = {}) => ({ name: "Trip to Japan", amount: "1200", target_month: target, category: "Savings", account_id: "", ...overrides });

  async function seed(db) {
    const container = ServiceContainer.forDatabase(db);
    const budgetRules = container.get("budgetRuleService");
    const ruleId = await budgetRules.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await budgetRules.setActiveBudgetRule(ruleId);
    const rule = await budgetRules.getActiveBudgetRule();
    const savingsId = rule.categories.find((c) => c.name === "Savings").id;
    await db.runAsync("INSERT INTO categories (id, name) VALUES (3, 'Savings')");
    await db.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (3, ${savingsId})`);
  }

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("savings-goal-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("savings-goal-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/savingsGoals").default);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      for (const table of ["savings_goals", "reconciliation_matches", "transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories"]) {
        await db.runAsync(`DELETE FROM ${table}`);
      }
    }
    await seed(householdDb);
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("serves the page with the add form and an empty state, in plain facts", async () => {
    const res = await request(app).get("/api/forecasts/goals");

    expect(res.status).to.equal(200);
    expect(res.text).to.include("Savings goals");
    expect(res.text).to.include('data-testid="goal-add-form"');
    expect(res.text).to.include('data-testid="goals-empty"');
    expect(findVoiceBreaches(res.text)).to.deep.equal([]);
  });

  it("previews the monthly amount before anything is saved", async () => {
    const res = await request(app).get("/api/forecasts/goals/preview").query({ amount: "1200", target_month: target });

    expect(res.status).to.equal(200);
    expect(res.text).to.include("$100.00");
    expect(res.text).to.include("12 months");
    expect(await goals(householdDb)).to.deep.equal([]);
  });

  it("previews nothing until the amount and month are there", async () => {
    const res = await request(app).get("/api/forecasts/goals/preview").query({ amount: "", target_month: target });
    expect(res.status).to.equal(200);
    expect(res.text).not.to.include("$");
  });

  it("adds the goal and its plan item to the request's household and lists its progress", async () => {
    const res = await request(app).post("/api/forecasts/goals").type("form").send(form());

    expect(res.status).to.equal(200);
    expect(res.text).to.include("Trip to Japan");
    expect(res.text).to.include('<dd data-testid="goal-left" title="$1,200.00">$1,200</dd>');
    expect(findVoiceBreaches(res.text)).to.deep.equal([]);
    expect(await goals(householdDb)).to.have.length(1);
    expect(await forecasts(householdDb)).to.deep.equal([{ id: (await goals(householdDb))[0].forecast_id, amount: -100, end_month: target }]);
    expect(await goals(desktopDb)).to.deep.equal([]);
  });

  it("answers a bad goal with the reason, as a 400", async () => {
    const res = await request(app).post("/api/forecasts/goals").type("form").set("HX-Request", "true").send(form({ amount: "-5" }));
    expect(res.status).to.equal(400);
    expect(res.text).to.include("alert-error");
  });

  it("asks before restating the plan item, then updates it once confirmed", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    const [goal] = await goals(householdDb);

    const ask = await request(app).post(`/api/forecasts/goals/${goal.id}`).type("form").send(form({ amount: "2400" }));
    expect(ask.status).to.equal(200);
    expect(ask.headers["hx-retarget"]).to.equal(`#goal-confirm-${goal.id}`);
    expect(ask.text).to.include('data-testid="goal-restatement"');
    expect(ask.text).to.include("$200.00");
    expect((await goals(householdDb))[0].amount).to.equal(1200);

    const done = await request(app).post(`/api/forecasts/goals/${goal.id}`).type("form").send(form({ amount: "2400", confirmed: "1" }));
    expect(done.status).to.equal(200);
    expect((await goals(householdDb))[0].amount).to.equal(2400);
    expect((await forecasts(householdDb))[0].amount).to.equal(-200);
  });

  it("lets only the add form hold back a month already past, so a goal whose month has passed can still be renamed", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    const res = await request(app).get("/api/forecasts/goals");
    const months = res.text.match(/<input[^>]*name="target_month"[^>]*>/g);
    expect(months).to.have.length(2);
    expect(months[0]).to.include("min=");
    expect(months[1]).not.to.include("min=");
  });

  it("draws no saved bar below empty when more was taken back than put in", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    const [goal] = await goals(householdDb);
    const [{ id }] = await householdDb.allAsync("INSERT INTO transactions (date, description, amount) VALUES (?, 'Back out', 50) RETURNING id", [`${getCurrentMonth()}-02`]);
    await householdDb.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')", [goal.forecast_id, id]);

    const res = await request(app).get("/api/forecasts/goals");
    expect(res.text).to.include('style="width: 0%"');
  });

  it("saves a rename at once", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    const [goal] = await goals(householdDb);

    const res = await request(app).post(`/api/forecasts/goals/${goal.id}`).type("form").send(form({ name: "Japan in spring" }));
    expect(res.headers["hx-retarget"]).to.equal(undefined);
    expect((await goals(householdDb))[0].name).to.equal("Japan in spring");
  });

  it("deletes a goal keeping or removing its plan item", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    await request(app).post("/api/forecasts/goals").type("form").send(form({ name: "Car" }));
    const [kept, removed] = await goals(householdDb);

    await request(app).post(`/api/forecasts/goals/${kept.id}/delete`).type("form").send({ plan_item: "keep" });
    await request(app).post(`/api/forecasts/goals/${removed.id}/delete`).type("form").send({ plan_item: "remove" });

    expect(await goals(householdDb)).to.deep.equal([]);
    expect((await forecasts(householdDb)).map((f) => f.id)).to.deep.equal([kept.forecast_id]);
  });

  it("refuses a delete that doesn't say what happens to the plan item", async () => {
    await request(app).post("/api/forecasts/goals").type("form").send(form());
    const [goal] = await goals(householdDb);
    const res = await request(app).post(`/api/forecasts/goals/${goal.id}/delete`).type("form").send({});
    expect(res.status).to.equal(400);
    expect(await goals(householdDb)).to.have.length(1);
  });

  it("answers a goal that isn't there with a 404", async () => {
    const res = await request(app).post("/api/forecasts/goals/999/delete").type("form").send({ plan_item: "keep" });
    expect(res.status).to.equal(404);
  });
});
