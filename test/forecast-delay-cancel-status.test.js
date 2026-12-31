const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const forecastRoutes = require("../dist/routes/forecast").default;

const JAN = "2026-01";
const FEB = "2026-02";

// #1130: user-input problems on delay/cancel answer 400/404, not 500.
describe("Forecast delay/cancel status codes (#1130)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;
  let forecastId;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("forecast-delay-cancel-status");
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

  const delay = (body, id = forecastId) =>
    request(app).post(`/api/forecast/items/${id}/delay`).send({ fromMonth: JAN, toMonth: FEB, ...body });
  const cancel = (body, id = forecastId) =>
    request(app).post(`/api/forecast/items/${id}/cancel`).send({ month: JAN, isPermanent: false, ...body });

  it("delay to a month not after the source answers 400", async () => {
    const res = await delay({ toMonth: JAN });
    expect(res.status).to.equal(400);
    expect(res.body.error.message || res.body.error).to.include("after the source month");
  });

  it("delaying an already delayed month answers 409", async () => {
    await delay({}).expect(200);
    const res = await delay({});
    expect(res.status).to.equal(409);
    expect(res.body.error.code).to.equal("CONFLICT");
  });

  it("delaying an unknown forecast answers 404", async () => {
    expect((await delay({}, 99999)).status).to.equal(404);
  });

  it("cancelling an already cancelled month answers 400", async () => {
    await cancel({}).expect(200);
    const res = await cancel({});
    expect(res.status).to.equal(400);
  });

  it("cancelling with a malformed month answers 400", async () => {
    expect((await cancel({ month: "2026-1" })).status).to.equal(400);
  });

  it("cancelling an unknown forecast answers 404", async () => {
    expect((await cancel({}, 99999)).status).to.equal(404);
  });
});
