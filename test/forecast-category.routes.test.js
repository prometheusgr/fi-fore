const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #1353: change a forecast's category from Days, for the whole series or one month. */
describe("PATCH /api/forecast/items/:id/category (#1353)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let app;
  let forecastService;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-category");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    forecastService = container.get("forecastService");

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", forecastRoutes);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const patch = (id, body) => request(app).patch(`/api/forecast/items/${id}/category`).send(body);

  const createMonthly = () =>
    forecastService.createForecastItem({ category: "Hobbies", amount: -120, frequency: "monthly", notes: "SoCal Edison", target_month: "2026-03" });

  it("series scope changes the category and nothing else", async () => {
    const item = await createMonthly();
    const res = await patch(item.id, { category: "Utilities", scope: "series", month: "2026-03" });
    expect(res.status).to.equal(200);
    const after = await forecastService.getForecastItem(item.id);
    expect(after.category).to.equal("Utilities");
    expect(Number(after.amount)).to.equal(-120);
    expect(after.frequency).to.equal("monthly");
    expect(after.notes).to.equal("SoCal Edison");
    expect(after.target_month).to.equal("2026-03");
  });

  it("scope defaults to the series", async () => {
    const item = await createMonthly();
    const res = await patch(item.id, { category: "Utilities" });
    expect(res.status).to.equal(200);
    expect((await forecastService.getForecastItem(item.id)).category).to.equal("Utilities");
  });

  it("occurrence scope moves one month: original skips it, a one-time copy holds the new category", async () => {
    const item = await createMonthly();
    const res = await patch(item.id, { category: "Utilities", scope: "occurrence", month: "2026-04" });
    expect(res.status).to.equal(200);
    expect((await forecastService.getForecastItem(item.id)).category).to.equal("Hobbies");
    expect(await forecastService.isForecastCancelledForMonth(item.id, "2026-04")).to.equal(true);
    expect(await forecastService.isForecastCancelledForMonth(item.id, "2026-05")).to.equal(false);
    const copy = res.body.data.item;
    expect(copy.id).to.not.equal(item.id);
    expect(copy.category).to.equal("Utilities");
    expect(copy.frequency).to.equal("once");
    expect(copy.target_month).to.equal("2026-04");
    expect(Number(copy.amount)).to.equal(-120);
    expect(copy.notes).to.equal("SoCal Edison");
  });

  it("occurrence scope on a one-time forecast just changes it", async () => {
    const item = await forecastService.createForecastItem({ category: "Hobbies", amount: -40, frequency: "once", notes: "Fee", target_month: "2026-03" });
    const res = await patch(item.id, { category: "Utilities", scope: "occurrence", month: "2026-03" });
    expect(res.status).to.equal(200);
    expect(res.body.data.item.id).to.equal(item.id);
    expect((await forecastService.getForecastItem(item.id)).category).to.equal("Utilities");
  });

  it("answers 400 for bad input and 404 for an unknown forecast", async () => {
    const item = await createMonthly();
    expect((await patch("abc", { category: "Utilities" })).status).to.equal(400);
    expect((await patch(item.id, {})).status).to.equal(400);
    expect((await patch(item.id, { category: "  " })).status).to.equal(400);
    expect((await patch(item.id, { category: "Utilities", scope: "weekly" })).status).to.equal(400);
    expect((await patch(item.id, { category: "Utilities", scope: "occurrence" })).status).to.equal(400);
    expect((await patch(item.id, { category: "Utilities", scope: "occurrence", month: "April" })).status).to.equal(400);
    expect((await patch(999999, { category: "Utilities" })).status).to.equal(404);
  });

  it("refuses a category forecast (budget): that is edited as a budget", async () => {
    const budget = await forecastService.createForecastItem({ category: "Food", amount: -500, frequency: "monthly", target_month: "2026-03", forecast_type: "category" });
    expect((await patch(budget.id, { category: "Utilities" })).status).to.equal(400);
  });

  it("refuses to cancel the same month twice", async () => {
    const item = await createMonthly();
    expect((await patch(item.id, { category: "Utilities", scope: "occurrence", month: "2026-04" })).status).to.equal(200);
    const again = await patch(item.id, { category: "Utilities", scope: "occurrence", month: "2026-04" });
    expect(again.status).to.equal(400);
  });
});
