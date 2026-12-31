// Update plan (#2464) over the sample household: the dialog's months section, and Plan items opened from Month.

const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("Update plan routes (#2464)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let app;
  let groceries;
  let utilities;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("update-plan-routes"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    const container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/forecast").default);
    app.use(errorHandler);
    const items = await container.get("forecastService").getUnlinkedForecasts();
    groceries = items.find((item) => item.category === "Groceries");
    utilities = items.find((item) => item.category === "Utilities");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("answers Groceries' months section: the chart, the average first, from next month", async () => {
    const res = await request(app).get(`/api/forecast/items/${groceries.id}/update-plan`).expect(200);
    expect(res.headers["content-type"]).to.match(/text\/html/);
    expect(res.text).to.include('data-testid="update-plan-chart"');
    expect(res.text).to.match(/value="average" data-amount="-707" checked/);
    expect(res.text).to.match(/name="update_from" value="2027-01"/);
  });

  it("leads with Needs review's charge from its month", async () => {
    const res = await request(app).get(`/api/forecast/items/${utilities.id}/update-plan?from=2026-12&charge=-168.31`).expect(200);
    expect(res.text).not.to.include('data-testid="update-plan-chart"');
    expect(res.text).to.match(/value="charge" data-amount="-168.31" checked/);
    expect(res.text).to.match(/name="update_from" value="2026-12"/);
  });

  it("refuses a bad month or charge, and a missing line", async () => {
    await request(app).get(`/api/forecast/items/${groceries.id}/update-plan?from=next`).expect(400);
    await request(app).get(`/api/forecast/items/${groceries.id}/update-plan?charge=lots`).expect(400);
    await request(app).get("/api/forecast/items/999999/update-plan").expect(404);
  });

  it("opens Plan items from Month with Back to Month and the line's dialog asked for, keeping neither in the reload", async () => {
    const html = (await request(app).get(`/api/forecasts?month=2026-12&show=off-plan&update=${groceries.id}&back=month`).expect(200)).text;
    expect(html).to.match(/data-testid="plan-back-to-month"[^>]*href="\/api\/month"|href="\/api\/month"[^>]*data-testid="plan-back-to-month"/);
    expect(html).to.include("Back to Trends");
    expect(html).to.include(`data-open-update="${groceries.id}"`);
    expect(html).to.match(/data-reload-url="\/api\/forecasts\?month=2026-12&amp;show=off-plan&amp;back=month"/);
  });

  it("shows no Back to Month on an ordinary visit", async () => {
    const html = (await request(app).get("/api/forecasts?month=2026-12").expect(200)).text;
    expect(html).not.to.include("plan-back-to-month");
    expect(html).not.to.include("data-open-update");
  });
});
