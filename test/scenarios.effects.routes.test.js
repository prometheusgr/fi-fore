const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2465: GET /api/scenarios/analysis/effects serves a what-if's figures from the request's household; the old analysis routes are gone.

describe("GET /api/scenarios/analysis/effects (#2465)", function () {
  this.timeout(15000);
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let household;
  let app;
  let carId;
  let childId;

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-effects-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-effects-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    household = ServiceContainer.forDatabase(householdDb);
    household.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    app = express();
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api/scenarios", require("../dist/routes/scenarios").default);
    app.use(errorHandler);

    const scenarios = household.get("scenarioService");
    await household.get("forecastService").createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    carId = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03" }, [
        { category: "Automotive", amount: -400, frequency: "monthly", target_month: "2027-03", end_month: "2032-02" },
      ])
    ).id;
    childId = (
      await scenarios.createScenarioWithItems({ name: "A child", is_active: false, start_month: "2027-09" }, [
        { category: "Childcare", amount: -1000, frequency: "monthly", target_month: "2027-10" },
      ])
    ).id;
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("serves the plan, each chosen what-if and Together from the request's household", async () => {
    const res = await request(app).get(`/api/scenarios/analysis/effects?compare=${carId},${childId}&together=1`);

    expect(res.status).to.equal(200);
    expect(res.body.thisMonth).to.equal("2026-12");
    expect(res.body.plan.leftMonthly).to.equal(5000);
    expect(res.body.whatIfs.map((row) => [row.name, row.takesMonthly])).to.deep.equal([
      ["A car", 400],
      ["A child", 1000],
    ]);
    expect(res.body.together.leftMonthly).to.equal(3600);
    expect(res.body.plan.netWorth.map((point) => point.year)).to.deep.equal([2027, 2031, 2036]);
  });

  it("leaves Together out unless asked for", async () => {
    const res = await request(app).get(`/api/scenarios/analysis/effects?compare=${carId},${childId}`);

    expect(res.status).to.equal(200);
    expect(res.body.together).to.equal(null);
  });

  it("answers the plan alone with no what-if chosen", async () => {
    const res = await request(app).get("/api/scenarios/analysis/effects");

    expect(res.status).to.equal(200);
    expect(res.body.whatIfs).to.deep.equal([]);
  });

  it("refuses an id that isn't a number, more than three what-ifs, and a what-if that doesn't exist", async () => {
    expect((await request(app).get("/api/scenarios/analysis/effects?compare=1,x")).status).to.equal(400);
    expect((await request(app).get("/api/scenarios/analysis/effects?compare=999")).status).to.equal(404);
    expect((await request(app).get(`/api/scenarios/analysis/effects?compare=${carId},${childId},${carId},${childId}`)).status).to.equal(200);
    expect((await request(app).get("/api/scenarios/analysis/effects?compare=1,2,3,4")).status).to.equal(400);
  });

  it("no longer serves the old analysis routes", async () => {
    expect((await request(app).get("/api/scenarios/analysis/projection")).status).to.equal(404);
    expect((await request(app).get("/api/scenarios/analysis/monthly-impacts")).status).to.equal(404);
  });
});
