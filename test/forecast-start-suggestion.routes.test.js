const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("GET /api/forecast/start-suggestion (#533)", function () {
  this.timeout(30000);

  let dbManager;
  let app;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-start-suggestion-route"),
    );
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    await container.get("accountService").createAccount("Route Checking", "cash");
    await container.get("accountService").createAccount("Route Card", "credit");
    await container.get("categoryService").createCategory("Gym");
    await container.get("categoryService").createCategory("Streaming");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          "2026-02-01,Route Checking,Iron Gym Membership,-40,Gym\n" +
          "2026-01-01,Route Checking,Iron Gym Membership,-40,Gym\n" +
          "2025-09-12,Route Card,Flix Streaming,-15,Streaming\n" +
          "2025-08-12,Route Card,Flix Streaming,-15,Streaming\n" +
          "2025-07-12,Route Card,Flix Streaming,-15,Streaming\n",
      );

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
  });

  it("returns the oldest matching month with its evidence", async () => {
    const res = await request(app).get("/api/forecast/start-suggestion").query({
      category: "Gym",
      amount: "-40",
      frequency: "monthly",
      notes: "Iron Gym",
      account_type: "cash",
      month: "2026-02",
    });
    expect(res.status).to.equal(200);
    expect(res.body.data.startMonth).to.equal("2026-01");
    expect(res.body.data.firstSeen).to.equal("2026-01-01");
    expect(res.body.data.evidence).to.have.length(2);
    expect(res.body.data.evidence[0]).to.include({
      date: "2026-02-01",
      description: "Iron Gym Membership",
      amount: -40,
    });
  });

  it("anchors at a named transaction's month and matches on its account type (#1149)", async () => {
    const [transaction] = await dbManager.allAsync(
      "SELECT id FROM transactions WHERE date = '2025-08-12'",
    );
    const res = await request(app).get("/api/forecast/start-suggestion").query({
      category: "Streaming",
      amount: "-15",
      frequency: "monthly",
      transaction_id: String(transaction.id),
    });
    expect(res.status).to.equal(200);
    expect(res.body.data.startMonth).to.equal("2025-07");
    expect(res.body.data.evidence.map((t) => t.date)).to.deep.equal([
      "2025-08-12",
      "2025-07-12",
    ]);
  });

  it("starts a forecast created from a transaction at its oldest matching month", async () => {
    const transactions = await dbManager.allAsync(
      "SELECT id FROM transactions WHERE date = '2026-02-01'",
    );
    const res = await request(app).post("/api/forecast/items").send({
      category: "Gym",
      amount: -40,
      frequency: "monthly",
      notes: "Iron Gym Membership",
      transaction_id: transactions[0].id,
    });
    expect(res.status).to.equal(201);
    expect(res.body.data.item.target_month).to.equal("2026-01");
  });

  it("keeps a start month the request names", async () => {
    const res = await request(app).post("/api/forecast/items").send({
      category: "Gym",
      amount: -40,
      frequency: "monthly",
      notes: "Iron Gym Membership",
      target_month: "2026-02",
    });
    expect(res.status).to.equal(201);
    expect(res.body.data.item.target_month).to.equal("2026-02");
  });

  it("rejects a request without an amount", async () => {
    const res = await request(app)
      .get("/api/forecast/start-suggestion")
      .query({ category: "Gym", frequency: "monthly" });
    expect(res.status).to.equal(400);
  });

  it("gives an edited forecast's first seen, last charge and recent average (#1564)", async () => {
    const created = await request(app).post("/api/forecast/items").send({
      category: "Streaming",
      amount: -15,
      frequency: "monthly",
      notes: "Flix Streaming",
      account_type: "credit",
      target_month: "2025-09",
    });
    const id = created.body.data.item.id;
    const [latest] = await dbManager.allAsync("SELECT id FROM transactions WHERE date = '2025-09-12'");
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')",
      [id, latest.id],
    );

    const res = await request(app).get(`/api/forecast/items/${id}/history`).query({ month: "2025-09" });

    expect(res.status).to.equal(200);
    const { suggestion, ...history } = res.body.data;
    expect(history).to.deep.equal({
      firstSeen: "2025-07-12",
      lastCharge: { date: "2025-09-12", amount: -15 },
      average: -15,
      averageCount: 1,
    });
    // #1578: the start evidence rides along, so the edit dialog scans history once.
    expect(suggestion.startMonth).to.equal("2025-07");
    expect(suggestion.firstSeen).to.equal("2025-07-12");
    expect(suggestion.evidence.map((charge) => charge.date)).to.deep.equal(["2025-09-12", "2025-08-12", "2025-07-12"]);
  });

  it("answers 404 for the history of a forecast that does not exist", async () => {
    const res = await request(app).get("/api/forecast/items/999999/history");
    expect(res.status).to.equal(404);
  });
});
