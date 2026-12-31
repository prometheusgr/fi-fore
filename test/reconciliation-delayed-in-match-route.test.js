/**
 * #447: the match API files a match under the occurrence it settles, so a
 * recurring forecast delayed into a month and that month's own occurrence each
 * keep a match slot, and a moved match reports which occurrence it left.
 */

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

describe("Reconciliation - match API for a delayed-in occurrence (#447)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let forecastId;
  let ownTransactionId;
  let delayedTransactionId;

  before(async () => {
    dbPath = getTestDatabasePath("delayed-in-match-route");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);

    await container.get("accountService").createAccount("Test Checking", "cash");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          `${FEB}-03,Test Checking,Rent one,-900.00,Rent\n` +
          `${FEB}-20,Test Checking,Rent two,-900.00,Rent`,
      );
    const transactions = await container
      .get("transactionRepository")
      .getAllTransactions({});
    ownTransactionId = transactions.find((t) => t.description === "Rent one").id;
    delayedTransactionId = transactions.find((t) => t.description === "Rent two").id;

    const forecastService = container.get("forecastService");
    const forecast = await forecastService.createForecastItem(
      { category: "Rent", amount: -900, frequency: "monthly", notes: "Rent", target_month: JAN },
    );
    forecastId = forecast.id;
    await forecastService.delayForecast(forecastId, JAN, FEB);

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api/reconciliation/data", reconciliationRoutes);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const match = (transactionId, body = {}) =>
    request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId: forecastId, transactionId, forecastMonth: FEB, ...body });

  const reconciliation = async () =>
    (await request(app).get(`/api/reconciliation/data/${FEB}`)).body.data;

  it("lists the delayed-in occurrence among the forecasts open to match", async () => {
    const recon = await reconciliation();
    const open = recon.unmatched_forecasts.filter((f) => f.forecast_id === forecastId);

    expect(open.map((f) => f.delayed_from).sort()).to.deep.equal([JAN, undefined]);

    const available = await request(app).get(
      `/api/reconciliation/data/${FEB}/available-matches?type=transaction&itemId=${ownTransactionId}`,
    );
    expect(available.body.data.items.map((i) => i.delayed_from).sort()).to.deep.equal([
      JAN,
      undefined,
    ]);
  });

  it("rejects an occurrence that is not a month", async () => {
    const response = await match(ownTransactionId, { occurrenceMonth: "January" });

    expect(response.status).to.equal(400);
  });

  it("fills each occurrence from its own transaction", async () => {
    expect((await match(delayedTransactionId, { occurrenceMonth: JAN })).status).to.equal(200);
    expect((await match(ownTransactionId)).status).to.equal(200);

    const recon = await reconciliation();
    const rows = recon.forecast_items.filter((f) => f.forecast_id === forecastId);
    const delayed = rows.find((f) => f.delayed_from === JAN);
    const own = rows.find((f) => f.delayed_from === undefined);

    expect(delayed.transaction_id).to.equal(delayedTransactionId);
    expect(own.transaction_id).to.equal(ownTransactionId);
    expect(recon.unmatched_forecasts.filter((f) => f.forecast_id === forecastId)).to.have.length(0);
  });

  it("names the occurrence a moved match left", async () => {
    const other = await container
      .get("forecastService")
      .createForecastItem({ category: "Rent", amount: -900, frequency: "once", notes: "Other rent", target_month: FEB });

    const response = await request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId: other.id, transactionId: ownTransactionId });

    expect(response.body.data.movedFrom).to.include({
      forecastItemId: forecastId,
      occurrenceMonth: FEB,
    });
  });
});
