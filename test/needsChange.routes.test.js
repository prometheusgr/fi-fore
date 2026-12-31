// #2582: Month's Needs card, Try a change's preview and Keep as what-if, over HTTP.

const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Month › Needs › Try a change routes (#2582)", function () {
  this.timeout(30000);
  let db;
  let app;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("needs-change-routes"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    const forecasts = services.get("forecastService");
    await forecasts.createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    await forecasts.createForecastItem({ category: "Home Mortgage", amount: -2800, frequency: "monthly", target_month: "2026-01", title: "Home loan" });
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = services;
      next();
    });
    app.use("/api", require("../dist/routes/month").default);
    app.use(errorHandler);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const whatIfCount = async () => (await services.get("scenarioService").getAllScenarios()).length;

  it("puts the Needs card on Month with Try a change's four starters, none chosen", async () => {
    const res = await request(app).get("/api/month").expect(200);
    expect(res.text).to.include('data-testid="needs-change"');
    expect(res.text).to.include("Needs 56% of money in, an average month of the plan ahead: 6 points over 50%.");
    const chips = [...res.text.matchAll(/data-action="needs-change-pick"[^>]*aria-pressed="false"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(chips).to.deep.equal(["A roommate", "A cheaper place", "A cheaper car", "Another way to get around"]);
  });

  it("answers a preview with the fact and both splits, and saves nothing", async () => {
    const before = await whatIfCount();
    const res = await request(app).get("/api/month/needs-change").query({ key: "roommate", "amount-0": "800" }).expect(200);
    expect(res.text).to.include("<strong>Needs 56% → 40%</strong>, under the 50% standard from January 2027");
    expect(res.text).to.include('name="amount-0" value="800"');
    expect(res.text).to.include("Keep as what-if");
    expect(res.text.match(/class="ratio-bar /g)).to.have.length(2);
    expect(await whatIfCount()).to.equal(before);
  });

  it("keeps the preview as a what-if being tried and links to it on What-if", async () => {
    const before = await whatIfCount();
    const res = await request(app).post("/api/month/needs-change/keep").type("form").send({ key: "roommate", "amount-0": "800" }).expect(200);
    const whatIfs = await services.get("scenarioService").getAllScenarios();
    expect(whatIfs).to.have.length(before + 1);
    const kept = whatIfs.find((w) => w.name === "A roommate");
    expect(res.text).to.include(`href="/api/scenarios?compare=${kept.id}"`);
    expect(res.text).to.include("Kept as a what-if: A roommate.");
  });

  it("refuses an unknown change and a negative amount as 400s", async () => {
    await request(app).get("/api/month/needs-change").query({ key: "child" }).expect(400);
    await request(app).post("/api/month/needs-change/keep").type("form").send({ key: "roommate", "amount-0": "-1" }).expect(400);
  });
});
