const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

const JAN = "2026-01";
const FEB = "2026-02";

// #1004: a recurring forecast delayed into a month and the month's own occurrence are reviewed apart.
describe("Reconciliation - review state per occurrence (#1004)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let forecastId;
  let delayId;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("review-occurrence");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);

    const forecastService = container.get("forecastService");
    const forecast = await forecastService.createForecastItem({ category: "Rent", amount: -900, frequency: "monthly", notes: "Rent", target_month: JAN });
    forecastId = forecast.id;
    ({ delay: { id: delayId } } = await forecastService.delayForecast(forecastId, JAN, FEB));

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api/reconciliation/data", reconciliationRoutes);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const post = (path, body) =>
    request(app).post(`/api/reconciliation/data/${path}`).send({ month: FEB, ...body });

  const rows = async () => {
    const recon = (await request(app).get(`/api/reconciliation/data/${FEB}`)).body.data;
    const mine = (list) => list.filter((f) => f.forecast_id === forecastId);
    return {
      open: mine(recon.unmatched_forecasts).map((f) => f.delayed_from ?? "own"),
      reviewed: mine(recon.reviewed_forecasts).map((f) => f.delayed_from ?? "own"),
    };
  };

  it("reviewing the month's own occurrence leaves the delayed-in one open", async () => {
    expect((await post("bulk-mark-reviewed", { forecast_ids: [forecastId] })).status).to.equal(200);

    expect(await rows()).to.deep.equal({ open: [JAN], reviewed: ["own"] });
  });

  it("reviews only the delayed-in occurrence it names", async () => {
    const response = await post("bulk-mark-reviewed", {
      forecast_occurrences: [{ forecast_id: forecastId, occurrence_month: JAN }],
    });

    expect(response.status).to.equal(200);
    expect(response.body.data.forecasts_updated).to.equal(1);
    expect(await rows()).to.deep.equal({ open: ["own"], reviewed: [JAN] });
  });

  it("returns only the named occurrence to Needs Review", async () => {
    await post("bulk-mark-reviewed", {
      forecast_occurrences: [
        { forecast_id: forecastId, occurrence_month: JAN },
        { forecast_id: forecastId, occurrence_month: FEB },
      ],
    });

    await post("bulk-unmark-reviewed", {
      forecast_occurrences: [{ forecast_id: forecastId, occurrence_month: JAN }],
    });

    expect(await rows()).to.deep.equal({ open: [JAN], reviewed: ["own"] });
  });

  it("rejects an occurrence that is not a month", async () => {
    const response = await post("bulk-mark-reviewed", {
      forecast_occurrences: [{ forecast_id: forecastId, occurrence_month: "January" }],
    });

    expect(response.status).to.equal(400);
  });

  it("cancelling the delay drops the review of its delayed-in occurrence", async () => {
    await post("bulk-mark-reviewed", {
      forecast_occurrences: [
        { forecast_id: forecastId, occurrence_month: JAN },
        { forecast_id: forecastId, occurrence_month: FEB },
      ],
    });

    await container.get("forecastService").cancelDelay(delayId);
    await container.get("forecastService").delayForecast(forecastId, JAN, FEB);

    expect(await rows()).to.deep.equal({ open: [JAN], reviewed: ["own"] });
  });
});
