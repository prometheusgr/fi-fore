const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2212: what the plan item routes say back reads Plan, never Forecast.
describe("plan item route messages say plan item (#2212)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let app;
  let forecastService;

  before(async () => {
    dbPath = getTestDatabasePath("plan-item-messages");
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
    app.use(errorHandler);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const messageOf = (res) => res.body?.data?.message ?? res.body?.message ?? res.body?.error?.message;

  it("deleting says Plan item deleted", async () => {
    const item = await forecastService.createForecastItem({ category: "Rent", amount: -1200, frequency: "monthly", target_month: "2026-03" });

    const res = await request(app).delete(`/api/forecast/items/${item.id}`).expect(200);

    expect(messageOf(res)).to.equal("Plan item deleted");
  });

  it("a missing or invalid item is named a plan item", async () => {
    const missing = await request(app).get("/api/forecast/items/999999").expect(404);
    const invalid = await request(app).get("/api/forecast/items/abc").expect(400);

    expect(messageOf(missing)).to.match(/^Plan item/);
    expect(messageOf(invalid)).to.equal("Invalid plan item ID");
  });

  it("cancelling says Plan item cancelled", async () => {
    const item = await forecastService.createForecastItem({ category: "Gym", amount: -40, frequency: "monthly", target_month: "2026-03" });

    const res = await request(app).post(`/api/forecast/items/${item.id}/cancel`).send({ month: "2026-04", isPermanent: false }).expect(200);

    expect(messageOf(res)).to.equal("Plan item cancelled for this month");
  });
});
