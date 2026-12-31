const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const forecastRoutes = require("../dist/routes/forecast").default;

const JAN = "2026-01";

// #1339: user-input problems on forecast create/update/link answer 400/404, not 500.
describe("Forecast create/update status codes (#1339)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;
  let forecastId;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("forecast-create-update-status");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    const forecast = await container
      .get("forecastService")
      .createForecastItem({ category: "Rent", amount: -900, frequency: "monthly", notes: "Rent", target_month: JAN });
    forecastId = forecast.id;

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", forecastRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const body = (over) => ({ category: "Gym", amount: -40, frequency: "monthly", target_month: JAN, ...over });
  const create = (over) => request(app).post("/api/forecast/items").send(body(over));
  const update = (over) => request(app).put(`/api/forecast/items/${forecastId}`).send(body(over));

  const cases = [
    ["invalid frequency", { frequency: "weekly" }, "Invalid frequency"],
    ["one-time without target_month", { frequency: "once", target_month: "" }, "target_month is required"],
    ["yearly without target_month", { frequency: "yearly", target_month: "" }, "target_month is required"],
    ["invalid forecast_type", { forecast_type: "bogus" }, "Invalid forecast_type"],
    ["invalid account_type", { account_type: "bogus" }, "Invalid account_type"],
    ["end month before start month", { end_month: "2025-12" }, "End month must be on or after the start month"],
  ];

  for (const [name, over, msg] of cases) {
    it(`create with ${name} answers 400`, async () => {
      const res = await create(over);
      expect(res.status).to.equal(400);
      expect(JSON.stringify(res.body)).to.include(msg);
    });
    it(`update with ${name} answers 400`, async () => {
      const res = await update(over);
      expect(res.status).to.equal(400);
      expect(JSON.stringify(res.body)).to.include(msg);
    });
  }

  it("create of a duplicate category forecast answers 400", async () => {
    await create({ forecast_type: "category", category: "Food" }).expect(201);
    const res = await create({ forecast_type: "category", category: "Food" });
    expect(res.status).to.equal(400);
    expect(JSON.stringify(res.body)).to.include("category forecast already exists");
  });

  it("linking to an unknown scenario answers 404 with the same message", async () => {
    const res = await request(app)
      .post(`/api/forecast/items/${forecastId}/link-scenario`)
      .send({ scenario_id: 99999 });
    expect(res.status).to.equal(404);
    expect(JSON.stringify(res.body)).to.include("Scenario with id 99999 does not exist");
  });
});
