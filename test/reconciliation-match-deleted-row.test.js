// #471: matching a transaction or forecast someone just deleted is a clear 404, not a bare FK 500.

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

describe("POST /api/reconciliation/data/match on a deleted row (#471)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;

  before(async () => {
    dbPath = getTestDatabasePath("match-deleted-row");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    await container.get("accountService").createAccount("Test Checking", "cash");

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api/reconciliation/data", reconciliationRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  async function createTransaction(description) {
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          `2026-03-15,Test Checking,${description},-50.00,Gym`,
      );
    const all = await container.get("transactionRepository").getAllTransactions({});
    return all.find((t) => t.description === description).id;
  }

  async function createForecast(notes) {
    return (
      await container
        .get("forecastService")
        .createForecastItem({ category: "Gym", amount: -50, frequency: "monthly", notes, target_month: "2026-03" })
    ).id;
  }

  const match = (forecastItemId, transactionId) =>
    request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId, transactionId, forecastMonth: "2026-03" });

  it("says the transaction is gone when it was deleted", async () => {
    const forecastId = await createForecast("Gym A");
    const transactionId = await createTransaction("Gym gone");
    await container.get("transactionService").deleteTransaction(transactionId);

    const response = await match(forecastId, transactionId);

    expect(response.status).to.equal(404);
    expect(response.body.error.message).to.equal(
      "That transaction was deleted. Refresh the page to see the current list.",
    );
  });

  it("says the forecast is gone when it was deleted", async () => {
    const forecastId = await createForecast("Gym B");
    const transactionId = await createTransaction("Gym kept");
    await container.get("forecastService").deleteForecastItem(forecastId);

    const response = await match(forecastId, transactionId);

    expect(response.status).to.equal(404);
    expect(response.body.error.message).to.equal(
      "That forecast was deleted. Refresh the page to see the current list.",
    );
  });
});
