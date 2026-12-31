const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/**
 * #857: a forecast created from a credit transaction starts as Credit, so
 * matching it shows no account-type alignment prompt.
 */
describe("POST /api/forecast/items account type from transaction (#857)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let app;
  let creditTxId;
  let cashTxId;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-create-account-type");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);

    const accountService = container.get("accountService");
    await accountService.createAccount("Test Checking", "cash");
    await accountService.createAccount("Test Visa", "credit");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          "2026-03-15,Test Visa,Card Shop,-80.00,Expense\n" +
          "2026-03-16,Test Checking,Corner Shop,-20.00,Expense",
      );
    const transactions = await container
      .get("transactionRepository")
      .getAllTransactions({});
    creditTxId = transactions.find((t) => t.description === "Card Shop").id;
    cashTxId = transactions.find((t) => t.description === "Corner Shop").id;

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

  const create = (body) =>
    request(app)
      .post("/api/forecast/items")
      .send({ category: "Expense", amount: -80, frequency: "once", target_month: "2026-03", ...body });

  it("inherits credit from a credit transaction", async () => {
    const res = await create({ transaction_id: creditTxId });

    expect(res.status).to.equal(201);
    expect(res.body.data.item.account_type).to.equal("credit");
    expect(res.body.data.matched).to.equal(true);
  });

  it("lets an explicit account_type win", async () => {
    const res = await create({
      transaction_id: creditTxId,
      account_type: "cash",
    });

    expect(res.body.data.item.account_type).to.equal("cash");
  });

  it("stays cash for a cash transaction", async () => {
    const res = await create({ transaction_id: cashTxId });

    expect(res.body.data.item.account_type).to.equal("cash");
  });

  it("defaults to cash with no transaction", async () => {
    const res = await create({});

    expect(res.body.data.item.account_type).to.equal("cash");
  });
});
