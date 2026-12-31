/**
 * #376: creating a forecast from a matched transaction says which forecast is
 * now unmatched.
 */

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("POST /api/forecast/items names the forecast it unmatched (#376)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let transactionId;
  let unmatchedTransactionId;
  let oldForecast;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-create-move-notice");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);

    const accountService = container.get("accountService");
    const transactionService = container.get("transactionService");
    const transactionRepo = container.get("transactionRepository");
    const forecastService = container.get("forecastService");
    const reconciliationService = container.get("reconciliationService");

    await accountService.createAccount("Test Checking", "cash");
    await transactionService.importTransactions(
      "date,account,description,amount,category\n" +
        "2026-03-15,Test Checking,Green Chef,-80.00,Expense\n" +
        "2026-03-16,Test Checking,Corner Shop,-20.00,Expense",
    );
    const transactions = await transactionRepo.getAllTransactions({});
    transactionId = transactions.find((t) => t.description === "Green Chef").id;
    unmatchedTransactionId = transactions.find(
      (t) => t.description === "Corner Shop",
    ).id;

    oldForecast = await forecastService.createForecastItem(
      { category: "Expense", amount: -75, frequency: "once", notes: "eBay", target_month: "2026-03" },
    );
    await reconciliationService.createMatch(oldForecast.id, transactionId);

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

  const createFromTransaction = (txId, notes) =>
    request(app).post("/api/forecast/items").send({
      category: "Expense",
      amount: -80,
      frequency: "once",
      notes,
      target_month: "2026-03",
      transaction_id: txId,
    });

  it("reports the forecast that lost the transaction", async () => {
    const res = await createFromTransaction(
      transactionId,
      "Green Chef monthly",
    );

    expect(res.status).to.equal(201);
    expect(res.body.data.matched).to.equal(true);
    expect(res.body.data.movedFrom).to.include({
      forecastItemId: oldForecast.id,
      category: "Expense",
      notes: "eBay",
    });
  });

  it("reports no move when the transaction had no match", async () => {
    const res = await createFromTransaction(
      unmatchedTransactionId,
      "Corner Shop monthly",
    );

    expect(res.status).to.equal(201);
    expect(res.body.data.matched).to.equal(true);
    expect(res.body.data.movedFrom).to.equal(null);
  });
});
