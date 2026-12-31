const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const forecastRoutes = require("../dist/routes/forecast").default;
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

const JAN = "2026-01";
const FEB = "2026-02";
const MAR = "2026-03";

// #1006: Cancel and Delay on a delayed-in row act on that occurrence only, never the month's own.
describe("Reconciliation - cancel and delay per occurrence (#1006)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let forecastId;
  let delayId;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("delayed-in-actions");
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
    app.use("/api", forecastRoutes);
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

  const cancel = (body) =>
    request(app)
      .post(`/api/forecast/items/${forecastId}/cancel`)
      .send({ month: FEB, isPermanent: false, ...body });

  const delay = (body) =>
    request(app)
      .post(`/api/forecast/items/${forecastId}/delay`)
      .send({ fromMonth: FEB, toMonth: MAR, ...body });

  const openRows = async (month) => {
    const recon = (await request(app).get(`/api/reconciliation/data/${month}`)).body.data;
    return recon.unmatched_forecasts
      .filter((f) => f.forecast_id === forecastId)
      .map((f) => f.delayed_from ?? "own")
      .sort();
  };

  it("cancelling the delayed-in occurrence leaves the month's own row", async () => {
    const response = await cancel({ occurrenceMonth: JAN });

    expect(response.status).to.equal(200);
    expect(response.body.data.cancellation.cancelled_month).to.equal(JAN);
    expect(await openRows(FEB)).to.deep.equal(["own"]);
  });

  it("cancelling the month's own occurrence leaves the delayed-in row", async () => {
    expect((await cancel({})).status).to.equal(200);

    expect(await openRows(FEB)).to.deep.equal([JAN]);
  });

  it("removing the cancellation brings the delayed-in row back", async () => {
    const { cancellation } = (await cancel({ occurrenceMonth: JAN })).body.data;

    const removed = await request(app).delete(`/api/forecast/cancellations/${cancellation.id}`);

    expect(removed.status).to.equal(200);
    expect(await openRows(FEB)).to.deep.equal([JAN, "own"]);
  });

  it("will not cancel a delayed-in occurrence for all future months", async () => {
    const response = await cancel({ occurrenceMonth: JAN, isPermanent: true });

    expect(response.status).to.equal(400);
    expect(await openRows(FEB)).to.deep.equal([JAN, "own"]);
  });

  it("rejects an occurrence that was not delayed into the month", async () => {
    expect((await cancel({ occurrenceMonth: "2025-12" })).status).to.equal(400);
    expect((await delay({ occurrenceMonth: "2025-12" })).status).to.equal(400);
    expect((await cancel({ occurrenceMonth: "January" })).status).to.equal(400);
  });

  it("will not name an occurrence of a one-time forecast, whose delay moved it outright", async () => {
    const forecastService = container.get("forecastService");
    const once = await forecastService.createForecastItem({ category: "Repair", amount: -300, frequency: "once", notes: "Boiler", target_month: JAN });
    await forecastService.delayForecast(once.id, JAN, FEB);

    const cancelled = await request(app)
      .post(`/api/forecast/items/${once.id}/cancel`)
      .send({ month: FEB, isPermanent: false, occurrenceMonth: JAN });
    const delayed = await request(app)
      .post(`/api/forecast/items/${once.id}/delay`)
      .send({ fromMonth: FEB, toMonth: MAR, occurrenceMonth: JAN });

    expect([cancelled.status, delayed.status]).to.deep.equal([400, 400]);
  });

  it("delaying the delayed-in occurrence again moves only it", async () => {
    const response = await delay({ occurrenceMonth: JAN });

    expect(response.status).to.equal(200);
    expect(response.body.data.delay).to.include({ id: delayId, from_month: JAN, to_month: MAR });
    expect(await openRows(FEB)).to.deep.equal(["own"]);
    expect(await openRows(MAR)).to.deep.equal([JAN, "own"]);
    const delays = await container.get("forecastService").getDelaysFromMonth(FEB);
    expect(delays).to.have.length(0);
  });

  it("keeps the delay's reason when the re-delay gives none", async () => {
    await container.get("forecastRepository").updateDelay(delayId, FEB, "Landlord away");

    await delay({ occurrenceMonth: JAN });

    const moved = await container.get("forecastService").getForecastDelay(forecastId, JAN);
    expect(moved.reason).to.equal("Landlord away");
  });

  it("re-delaying drops the review the occurrence held in the month it left", async () => {
    await request(app)
      .post("/api/reconciliation/data/bulk-mark-reviewed")
      .send({ month: FEB, forecast_occurrences: [{ forecast_id: forecastId, occurrence_month: JAN }] });

    await delay({ occurrenceMonth: JAN });

    const reviewed = await container.get("forecastRepository").getReviewedOccurrencesForMonth(FEB);
    expect(reviewed).to.deep.equal([]);
  });

  it("will not re-delay to the month it already sits in or earlier", async () => {
    expect((await delay({ occurrenceMonth: JAN, toMonth: FEB })).status).to.not.equal(200);
    expect(await openRows(FEB)).to.deep.equal([JAN, "own"]);
  });

  it("delaying the month's own occurrence leaves the delayed-in row", async () => {
    expect((await delay({})).status).to.equal(200);

    expect(await openRows(FEB)).to.deep.equal([JAN]);
    expect(await openRows(MAR)).to.deep.equal([FEB, "own"]);
  });

  it("cancelling the re-delay's delay returns the occurrence to the month it was due", async () => {
    await delay({ occurrenceMonth: JAN });

    expect((await request(app).delete(`/api/forecast/delays/${delayId}`)).status).to.equal(200);

    expect(await openRows(JAN)).to.deep.equal(["own"]);
    expect(await openRows(MAR)).to.deep.equal(["own"]);
  });
});
