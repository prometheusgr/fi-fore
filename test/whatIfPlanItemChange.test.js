// #2748: "A plan item changes" — a what-if stops a plan item, or changes its amount, with lines set against the plan.

const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { alreadyStopped, planItemChoices, planItemChangeLine, withPermanentEnds } = require("../dist/services/planItemChanges");
const { renderWhatIfPage } = require("../dist/views/WhatIfView");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const plan = (fields) => ({ id: 1, category: "Rent", amount: -1500, frequency: "monthly", target_month: "2026-01", ...fields });
const roommate = { id: 9, name: "A roommate", start_month: "2027-03", end_month: null };

describe("A plan item changes (#2748)", function () {
  this.timeout(20000);

  describe("planItemChoices()", () => {
    it("lists the plan's own items, income and expenses, that come due while the what-if runs, by category", () => {
      const items = [
        plan({ id: 1, category: "Rent" }),
        plan({ id: 2, category: "Paycheck", amount: 5000 }),
        plan({ id: 3, category: "Insurance", amount: -600, frequency: "quarterly", target_month: "2026-02" }),
        plan({ id: 4, category: "Automotive", amount: -300, frequency: "monthly", interval_months: 6, target_month: "2026-05" }),
        plan({ id: 5, category: "Taxes", amount: -3200, frequency: "yearly", target_month: "2026-04" }),
        plan({ id: 6, category: "Gifts", amount: -900, frequency: "once", target_month: "2027-12" }),
      ];
      const choices = planItemChoices(items, roommate);
      expect(choices.map((c) => c.id)).to.deep.equal([4, 6, 3, 2, 1, 5]);
      expect(choices.find((c) => c.id === 2)).to.include({ label: "Paycheck", category: "Paycheck", amount: 5000, frequency: "monthly" });
      expect(choices.find((c) => c.id === 4)).to.include({ interval_months: 6 });
    });

    it("leaves out what-if lines, items ended or done before it starts, and items not due before it ends", () => {
      const items = [
        plan({ id: 1, scenario_id: 4 }),
        plan({ id: 2, end_month: "2027-02" }),
        plan({ id: 3, frequency: "once", target_month: "2027-01" }),
        plan({ id: 4, frequency: "yearly", target_month: "2026-09" }),
        plan({ id: 5, amount: 0 }),
        plan({ id: 6, frequency: "yearly", target_month: "2026-04", end_month: "2027-03" }),
        plan({ id: 7, forecast_type: "category" }),
      ];
      expect(planItemChoices(items, { ...roommate, end_month: "2027-06" }).map((c) => c.id)).to.deep.equal([]);
    });

    it("tells twins apart by the month they come due, so the one stopped is the one that leaves (#2748 review)", () => {
      const january = plan({ id: 1, category: "Insurance", amount: -500, frequency: "yearly", target_month: "2026-01" });
      const july = plan({ id: 2, category: "Insurance", amount: -500, frequency: "yearly", target_month: "2026-07" });
      const julyStop = planItemChangeLine(july, roommate, "stop");
      expect(planItemChoices([january, july], roommate, [julyStop]).map((c) => c.id)).to.deep.equal([1]);
      expect(alreadyStopped(july, [january, july], [julyStop], roommate)).to.equal(true);
      expect(alreadyStopped(january, [january, july], [julyStop], roommate)).to.equal(false);
    });

    it("tells look-alikes apart by name, and still knows a stop after the what-if's start moves (#2748 review)", () => {
      const netflix = plan({ id: 1, category: "Subscriptions", title: "Netflix", amount: -15 });
      const spotify = plan({ id: 2, category: "Subscriptions", title: "Spotify", amount: -15 });
      const spotifyStop = planItemChangeLine(spotify, roommate, "stop");
      expect(planItemChoices([netflix, spotify], roommate, [spotifyStop]).map((c) => c.id)).to.deep.equal([1]);
      const later = { ...roommate, start_month: "2027-05" };
      expect(planItemChoices([netflix, spotify], later, [spotifyStop]).map((c) => c.id)).to.deep.equal([1]);
      expect(alreadyStopped(spotify, [netflix, spotify], [spotifyStop], later)).to.equal(true);
      const handMade = { ...spotifyStop, title: "Refund" };
      expect(planItemChoices([spotify], roommate, [handMade]).map((c) => c.id)).to.deep.equal([2]);
    });

    it("leaves out an item whose months hang on a start month it doesn't have; a monthly one starts with the what-if (#2748 review)", () => {
      expect(planItemChangeLine(plan({ frequency: "quarterly", target_month: undefined }), roommate, "stop")).to.equal(null);
      expect(planItemChoices([plan({ id: 2, frequency: "once", target_month: undefined })], roommate)).to.deep.equal([]);
      expect(planItemChangeLine(plan({ target_month: undefined }), roommate, "stop")).to.include({ target_month: "2027-03" });
    });

    it("gives a stop to the look-alike whose first month it starts in (#2748 review)", () => {
      const a = plan({ id: 1, category: "Gym", amount: -50, target_month: "2026-01" });
      const b = plan({ id: 2, category: "Gym", amount: -50, target_month: "2027-06" });
      const bStop = planItemChangeLine(b, roommate, "stop");
      expect(planItemChoices([a, b], roommate, [bStop]).map((c) => c.id)).to.deep.equal([1]);
      expect(alreadyStopped(b, [a, b], [bStop], roommate)).to.equal(true);
      expect(alreadyStopped(a, [a, b], [bStop], roommate)).to.equal(false);
    });

    it("knows a stop whose category was stored in the category's own spelling (#2748 review)", () => {
      const item = plan({ id: 1, category: "groceries ", amount: -80 });
      const stop = { ...planItemChangeLine(item, roommate, "stop"), category: "Groceries" };
      expect(planItemChoices([item], roommate, [stop])).to.deep.equal([]);
    });

    it("tells look-alikes apart by account and card (#2748 review)", () => {
      const cash = plan({ id: 1, category: "Gym", amount: -50, account_type: "cash" });
      const credit = plan({ id: 2, category: "Gym", amount: -50, account_type: "credit" });
      const carded = plan({ id: 3, category: "Gym", amount: -50, account_type: "cash", card_account_id: 4 });
      const cashStop = planItemChangeLine(cash, roommate, "stop");
      expect(planItemChoices([credit, carded, cash], roommate, [cashStop]).map((c) => c.id)).to.have.members([2, 3]);
      expect(alreadyStopped(cash, [credit, carded, cash], [cashStop], roommate)).to.equal(true);
    });

    it("leaves out an item the what-if already stops, but not its identical twin", () => {
      const items = [plan({ id: 1, category: "Subscriptions", amount: -50 }), plan({ id: 2, category: "Subscriptions", amount: -50 }), plan({ id: 3 })];
      const lines = [{ category: "Subscriptions", title: "Subscriptions stops", amount: 50, frequency: "monthly", interval_months: null, target_month: "2027-03", end_month: null, scenario_id: 9 }];
      expect(planItemChoices(items, roommate, lines).map((c) => c.id)).to.deep.equal([3, 2]);
    });
  });

  describe("withPermanentEnds()", () => {
    it("ends an item the month before its earliest permanent cancellation; a one-month skip leaves it be (#2748 review)", () => {
      const items = [plan({ id: 1 }), plan({ id: 2, end_month: "2027-01" }), plan({ id: 3 })];
      const cancellations = [
        { forecast_id: 1, cancelled_month: "2027-08", is_permanent: 1 },
        { forecast_id: 1, cancelled_month: "2027-05", is_permanent: 1 },
        { forecast_id: 2, cancelled_month: "2027-06", is_permanent: 1 },
        { forecast_id: 3, cancelled_month: "2027-04", is_permanent: 0 },
      ];
      expect(withPermanentEnds(items, cancellations).map((i) => i.end_month)).to.deep.equal(["2027-04", "2027-01", undefined]);
    });
  });

  describe("alreadyStopped()", () => {
    it("counts only the twins that come due while the what-if runs (#2748 review)", () => {
      const ended = plan({ id: 1, category: "Subscriptions", amount: -15, end_month: "2025-12" });
      const active = plan({ id: 2, category: "Subscriptions", amount: -15 });
      const stop = { category: "Subscriptions", title: "Subscriptions stops", amount: 15, frequency: "monthly", interval_months: null, target_month: "2027-03", end_month: null };
      expect(alreadyStopped(active, [ended, active], [stop], roommate)).to.equal(true);
      expect(alreadyStopped(active, [ended, active], [], roommate)).to.equal(false);
    });
  });

  describe("planItemChangeLine()", () => {
    it("stops an expense with the opposite amount, its own frequency and end, from its first due month in the what-if", () => {
      const item = plan({ title: "Rent", category: "Rent", frequency: "quarterly", target_month: "2026-02", end_month: "2030-12", account_type: "cash" });
      expect(planItemChangeLine(item, roommate, "stop")).to.deep.equal({
        category: "Rent",
        title: "Rent stops",
        amount: 1500,
        frequency: "quarterly",
        interval_months: null,
        target_month: "2027-05",
        end_month: "2030-12",
        account_type: "cash",
        card_account_id: undefined,
      });
    });

    it("keeps the card the plan item pays (#2748 review)", () => {
      const line = planItemChangeLine(plan({ card_account_id: 7, card_chosen: 1 }), roommate, "stop");
      expect(line).to.include({ card_account_id: 7 });
      expect(planItemChangeLine(plan({ card_account_id: null, card_chosen: 1 }), roommate, "stop")).to.include({ card_account_id: null });
    });

    it("stops income with a negative line, keeps an every-N-months repeat, and names the change of amount 'now'", () => {
      const line = planItemChangeLine(plan({ category: "Paycheck", amount: 5000, interval_months: 2, target_month: "2027-04" }), roommate, "amount");
      expect(line).to.include({ amount: -5000, title: "Paycheck now", frequency: "monthly", interval_months: 2, target_month: "2027-04", end_month: null });
    });

    it("has no line when the item never comes due in the what-if", () => {
      expect(planItemChangeLine(plan({ end_month: "2027-01" }), roommate, "stop")).to.equal(null);
    });
  });

  describe("POST /api/scenarios/:id/plan-item-changes", () => {
    let db;
    let app;
    let services;

    before(async () => {
      db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-plan-item-change"));
      await db.waitUntilReady();
      services = ServiceContainer.forDatabase(db);
      services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
      app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.services = services;
        next();
      });
      app.use("/api/scenarios", require("../dist/routes/scenarios").default);
      app.use(errorHandler);
    });

    beforeEach(async () => {
      await db.runAsync("DELETE FROM forecasts");
      await db.runAsync("DELETE FROM scenarios");
    });

    after(async () => {
      await db.close();
      DatabaseManager.clearTestInstance(db.getDatabasePath());
      fs.rmSync(db.getDatabasePath(), { force: true });
    });

    async function seed() {
      const forecasts = services.get("forecastService");
      const rent = await forecasts.createForecastItem({ category: "Rent", title: "Rent", amount: -1500, frequency: "monthly", target_month: "2026-01" });
      const whatIf = await services.get("scenarioService").createScenarioWithItems({ name: "A roommate", is_active: false, start_month: "2027-03" }, []);
      return { rent, whatIf };
    }

    it("stops the plan item with one line in the what-if, and the plan item stays as it is", async () => {
      const { rent, whatIf } = await seed();
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "stop" }).expect(201);
      expect(res.body.line).to.include({ category: "Rent", title: "Rent stops", amount: 1500, frequency: "monthly", target_month: "2027-03", scenario_id: whatIf.id });
      expect(res.body.replacement).to.equal(null);
      const lines = await services.get("scenarioService").getScenarioItems(whatIf.id);
      expect(lines).to.have.length(1);
      const kept = await services.get("forecastService").getForecastItem(rent.id);
      expect(kept).to.include({ amount: -1500, scenario_id: null });
    });

    it("a change of amount adds the stop and hands back the new line's fields, its amount left to type", async () => {
      const { rent, whatIf } = await seed();
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "amount" }).expect(201);
      expect(res.body.line).to.include({ title: "Rent now", amount: 1500 });
      expect(res.body.replacement).to.deep.include({
        scenario_id: whatIf.id,
        category: "Rent",
        title: "Rent at the new amount",
        frequency: "monthly",
        target_month: "2027-03",
        sign: -1,
      });
      expect(res.body.replacement).to.have.property("card_account_id");
      expect(await services.get("scenarioService").getScenarioItems(whatIf.id)).to.have.length(1);
    });

    it("refuses a what-if line, an unknown item or change, and an item that never comes due in the what-if", async () => {
      const { rent, whatIf } = await seed();
      const other = await services.get("scenarioService").createScenarioWithItems({ name: "Other", is_active: false, start_month: "2027-03" }, [
        { category: "Rent", amount: -100, frequency: "monthly", target_month: "2027-03" },
      ]);
      const [line] = await services.get("scenarioService").getScenarioItems(other.id);
      await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: line.id, change: "stop" }).expect(404);
      await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: 999999, change: "stop" }).expect(404);
      await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "half" }).expect(400);
      const ended = await services.get("forecastService").createForecastItem({ category: "Gym", amount: -50, frequency: "monthly", target_month: "2026-01", end_month: "2027-01" });
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: ended.id, change: "stop" }).expect(400);
      expect(res.body.error.message).to.equal("Gym doesn't come due while A roommate runs");
      await request(app).post(`/api/scenarios/424242/plan-item-changes`).send({ forecast_id: rent.id, change: "stop" }).expect(404);
    });

    it("refuses a category budget, which a line the other way can't stand against (#2748 review)", async () => {
      const { whatIf } = await seed();
      const groceries = await services.get("forecastService").createForecastItem({ category: "Groceries", amount: -600, frequency: "monthly", forecast_type: "category", target_month: "2026-01" });
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: groceries.id, change: "stop" }).expect(400);
      expect(res.body.error.message).to.equal("Groceries is a category budget: a what-if can't change it yet");
    });

    it("reads a permanent cancellation as the item's end (#2748 review)", async () => {
      const { rent, whatIf } = await seed();
      const forecasts = services.get("forecastService");
      await forecasts.cancelForecast(rent.id, "2027-09", true);
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "stop" }).expect(201);
      expect(res.body.line).to.include({ end_month: "2027-08" });
      const gym = await forecasts.createForecastItem({ category: "Gym", amount: -50, frequency: "monthly", target_month: "2026-01" });
      await forecasts.cancelForecast(gym.id, "2027-02", true);
      await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: gym.id, change: "stop" }).expect(400);
      const data = await services.get("whatIfPageService").getPage({ compare: [whatIf.id], together: false });
      expect(data.groups[0].planItems.map((c) => c.label)).to.not.include("Gym");
    });

    it("refuses to stop the same plan item twice in one what-if", async () => {
      const { rent, whatIf } = await seed();
      await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "stop" }).expect(201);
      const res = await request(app).post(`/api/scenarios/${whatIf.id}/plan-item-changes`).send({ forecast_id: rent.id, change: "amount" }).expect(409);
      expect(res.body.error.message).to.equal("A roommate already sets Rent against the plan");
      expect(await services.get("scenarioService").getScenarioItems(whatIf.id)).to.have.length(1);
    });
  });

  describe("the what-if card", () => {
    let db;
    let services;

    before(async () => {
      db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-plan-item-change-view"));
      await db.waitUntilReady();
      services = ServiceContainer.forDatabase(db);
      services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
      const forecasts = services.get("forecastService");
      await forecasts.createForecastItem({ category: "Rent", title: "Rent", amount: -1500, frequency: "monthly", target_month: "2026-01" });
      await forecasts.createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
      await forecasts.createForecastItem({ category: "Taxes", title: "Property tax", amount: -3200, frequency: "yearly", target_month: "2026-04" });
      await forecasts.createForecastItem({ category: "Gym", amount: -40, frequency: "monthly", target_month: "2026-01", end_month: "2027-06" });
    });

    after(async () => {
      await db.close();
      DatabaseManager.clearTestInstance(db.getDatabasePath());
      fs.rmSync(db.getDatabasePath(), { force: true });
    });

    it("carries each what-if's plan items to choose from", async () => {
      const whatIf = await services.get("scenarioService").createScenarioWithItems({ name: "A roommate", is_active: false, start_month: "2027-03" }, []);
      const data = await services.get("whatIfPageService").getPage({ compare: [whatIf.id], together: false });
      expect(data.groups[0].planItems.map((c) => c.label)).to.deep.equal(["Gym", "Paycheck", "Rent", "Property tax"]);
    });

    it("offers A plan item changes… beside + Add line, a picker grouped by category with amount and how often", async () => {
      const whatIf = await services.get("scenarioService").createScenarioWithItems({ name: "A sabbatical", is_active: false, start_month: "2027-03" }, []);
      const html = renderWhatIfPage(await services.get("whatIfPageService").getPage({ compare: [whatIf.id], together: false }));
      const tools = html.slice(html.indexOf(`<span class="whatif-group-tools">`));
      expect(tools.indexOf('data-testid="whatif-add-line"')).to.be.lessThan(tools.indexOf('data-testid="whatif-plan-item-change"'));
      expect(html).to.match(/data-testid="whatif-plan-item-change"[^>]*>A plan item changes…<\/button>/);
      expect(html).to.include(`aria-controls="whatif-change-${whatIf.id}"`);
      expect(html).to.include('<optgroup label="Rent"><option value="');
      expect(html).to.match(/<option value="\d+">Rent · −\$1,500 · Monthly<\/option>/);
      expect(html).to.match(/<option value="\d+">Property tax · −\$3,200 · Yearly · Apr<\/option>/);
      expect(html).to.match(/<option value="\d+">Paycheck · \$5,000 · Monthly<\/option>/);
      expect(html).to.match(/<option value="\d+">Gym · −\$40 · Monthly · until Jun 2027<\/option>/);
      expect(html).to.include('value="stop" checked');
      expect(html).to.include("Stops entirely");
      expect(html).to.include("Changes to a new amount");
      expect(html).to.include("The plan item itself stays as it is.");
      expect(html).to.not.match(/\son(click|change|submit)=/);
    });

    it("says why when no plan item comes due while the what-if runs", async () => {
      const whatIf = await services.get("scenarioService").createScenarioWithItems({ name: "Long ago", is_active: false, start_month: "2020-01", end_month: "2020-02" }, []);
      const html = renderWhatIfPage(await services.get("whatIfPageService").getPage({ compare: [whatIf.id], together: false }));
      expect(html).to.match(/data-testid="whatif-plan-item-change"[^>]*disabled/);
      expect(html).to.include('data-testid="whatif-plan-item-change-disabled-reason"');
      expect(html).to.include("No plan item comes due while it runs.");
    });
  });
});
