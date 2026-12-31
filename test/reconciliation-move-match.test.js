/**
 * #510: a transaction belongs to one forecast. Matching it again moves the
 * match, and the response names the forecast that lost it.
 */

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

const MONTH = "2026-03";

describe("Reconciliation - moving a transaction's match (#510)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let transactionId;
  let firstForecastId;
  let secondForecastId;

  before(async () => {
    dbPath = getTestDatabasePath("move-match");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);

    const accountService = container.get("accountService");
    const transactionService = container.get("transactionService");
    const transactionRepo = container.get("transactionRepository");
    const forecastService = container.get("forecastService");

    await accountService.createAccount("Test Checking", "cash");
    await transactionService.importTransactions(
      "date,account,description,amount,category\n" +
        `${MONTH}-15,Test Checking,ACME paycheck,2500.00,Income`,
    );

    const transactions = await transactionRepo.getAllTransactions({});
    transactionId = transactions.find(
      (t) => t.description === "ACME paycheck",
    ).id;

    const first = await forecastService.createForecastItem(
      { category: "Income", amount: 2500, frequency: "once", notes: "ACME paycheck", target_month: MONTH },
    );
    const second = await forecastService.createForecastItem(
      { category: "Income", amount: 2500, frequency: "once", notes: "ACME paycheck second", target_month: MONTH },
    );
    firstForecastId = first.id;
    secondForecastId = second.id;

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

  const match = (forecastItemId) =>
    request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId, transactionId });

  const suggestions = async () =>
    (await request(app).get(`/api/reconciliation/data/${MONTH}/suggestions`))
      .body.data;

  const reconciliation = async () =>
    (await request(app).get(`/api/reconciliation/data/${MONTH}`)).body.data;

  it("moves the match to the second forecast and reports the old one", async () => {
    const firstResponse = await match(firstForecastId);
    expect(firstResponse.status).to.equal(200);
    expect(firstResponse.body.data.movedFrom).to.equal(null);

    const stillSuggested = (await suggestions()).find(
      (s) =>
        s.forecast_item_id === secondForecastId &&
        s.transaction_id === transactionId,
    );
    expect(stillSuggested).to.be.undefined;

    const secondResponse = await match(secondForecastId);
    expect(secondResponse.status).to.equal(200);
    expect(secondResponse.body.data.movedFrom).to.include({
      forecastItemId: firstForecastId,
      category: "Income",
      notes: "ACME paycheck",
    });

    const matches = await container
      .get("reconciliationRepository")
      .getMatchesByTransaction(transactionId);
    expect(matches.map((m) => m.forecast_item_id)).to.deep.equal([
      secondForecastId,
    ]);

    const recon = await reconciliation();
    const unmatchedIds = recon.unmatched_forecasts.map((f) => f.forecast_id);
    expect(unmatchedIds).to.include(firstForecastId);
    expect(unmatchedIds).to.not.include(secondForecastId);
    expect(recon.summary.matched_forecast_items).to.equal(1);
    expect(recon.summary.matched_transactions).to.equal(1);
  });
});
