// #1634: the Find Match dialog's candidates come ranked by scoreMatch, the scorer behind Needs Review suggestions.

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

describe("GET available-matches ranks candidates by scoreMatch (#1634)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let app;
  let groceriesForecastId;
  let tvForecastId;
  let transactionIds;

  before(async () => {
    dbPath = getTestDatabasePath("available-matches-ranking");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);

    await container.get("accountService").createAccount("Test Checking", "cash");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          `${FEB}-03,Test Checking,BIG TV STORE,-500.00,Electronics\n` +
          `${FEB}-05,Test Checking,TRADER JOES 552,-98.00,Groceries\n` +
          `${FEB}-07,Test Checking,CORNER FUEL,-100.00,Fuel\n` +
          `${JAN}-12,Test Checking,TRADER JOES 552,-97.00,Groceries`,
      );
    const transactions = await container.get("transactionRepository").getAllTransactions({});
    transactionIds = Object.fromEntries(
      transactions.map((t) => [`${t.description} ${t.date.slice(0, 7)}`, t.id]),
    );

    const forecastService = container.get("forecastService");
    groceriesForecastId = (await forecastService.createForecastItem({ category: "Groceries", amount: -100, frequency: "monthly", notes: "Trader Joes", target_month: FEB })).id;
    tvForecastId = (await forecastService.createForecastItem({ category: "Electronics", amount: -480, frequency: "monthly", notes: "Big TV", target_month: FEB })).id;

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

  const available = (month, query) =>
    request(app).get(`/api/reconciliation/data/${month}/available-matches`).query(query).expect(200);

  const confidences = (items) => items.map((item) => item.confidence);

  it("lists a forecast's transactions best match first, each with its confidence", async () => {
    const { body } = await available(FEB, { type: "forecast", itemId: groceriesForecastId });
    const items = body.data.items;
    expect(items[0].transaction_id).to.equal(transactionIds[`TRADER JOES 552 ${FEB}`]);
    expect(confidences(items)).to.deep.equal([...confidences(items)].sort((a, b) => b - a));
    expect(items[0].confidence).to.be.above(items[1].confidence);
  });

  it("puts first the transaction Needs Review suggests for that forecast", async () => {
    const reconciliation = await container.get("getMonthlyReconciliationUseCase").execute(FEB);
    const suggestions = await container.get("matchingService").generateMatchSuggestions(reconciliation);
    const top = suggestions.find((s) => s.forecast_item_id === groceriesForecastId);

    const { body } = await available(FEB, { type: "forecast", itemId: groceriesForecastId });
    expect(body.data.items[0].transaction_id).to.equal(top.transaction_id);
    expect(body.data.items[0].confidence).to.equal(top.confidence);
  });

  it("labels each candidate with the stars Needs Review shows for its confidence", async () => {
    const { getConfidenceStars } = require("../dist/views/helpers/MatchHelpers");
    const { body } = await available(FEB, { type: "forecast", itemId: groceriesForecastId });
    for (const item of body.data.items) expect(item.stars).to.equal(getConfidenceStars(item.confidence));
  });

  it("lists a transaction's forecasts best match first", async () => {
    const { body } = await available(FEB, { type: "transaction", itemId: transactionIds[`TRADER JOES 552 ${FEB}`] });
    const items = body.data.items;
    expect(items.map((item) => item.forecast_id)).to.deep.equal([groceriesForecastId, tvForecastId]);
    expect(items[0].confidence).to.be.above(items[1].confidence);
  });

  it("scores against the source's own month while browsing another", async () => {
    const { body } = await available(JAN, { type: "forecast", itemId: groceriesForecastId, sourceMonth: FEB });
    const [item] = body.data.items.filter((i) => i.transaction_id === transactionIds[`TRADER JOES 552 ${JAN}`]);
    expect(item.confidence).to.be.above(0);
  });
});
