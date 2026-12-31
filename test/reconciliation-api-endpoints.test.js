/**
 * Reconciliation data API: parameter validation, available matches and category notes,
 * on an isolated test database.
 */

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

const MONTH = "2025-11";
const BASE = "/api/reconciliation/data";

describe("Reconciliation API Endpoints", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;

  before(async () => {
    dbPath = getTestDatabasePath("reconciliation-api-endpoints");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);

    await container.get("accountService").createAccount("Test Checking", "cash");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          `${MONTH}-05,Test Checking,Small groceries,-100.00,Groceries\n` +
          `${MONTH}-10,Test Checking,Big groceries,-200.00,Groceries\n` +
          `${MONTH}-12,Test Checking,Mid groceries,-150.00,Groceries`,
      );
    await container
      .get("forecastService")
      .createForecastItem({ category: "Groceries", amount: -150, frequency: "monthly", notes: "Test forecast", target_month: MONTH });

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use(BASE, reconciliationRoutes);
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

  describe(`GET ${BASE}/:month/available-matches`, () => {
    const available = (query) => request(app).get(`${BASE}/${MONTH}/available-matches`).query(query);

    it("returns 400 when type is missing", async () => {
      const res = await available({ itemId: "1" });

      expect(res.status).to.equal(400);
      expect(res.body.success).to.equal(false);
      expect(res.body.error.message).to.include("type and itemId are required");
    });

    it("returns 400 when itemId is missing", async () => {
      const res = await available({ type: "forecast" });

      expect(res.status).to.equal(400);
      expect(res.body.error.message).to.include("type and itemId are required");
    });

    it("returns 400 when type is invalid", async () => {
      const res = await available({ type: "invalid", itemId: "1" });

      expect(res.status).to.equal(400);
      expect(res.body.error.message).to.include("Invalid type");
    });

    it("lists unmatched transactions for a forecast, best match first", async () => {
      const res = await available({ type: "forecast", itemId: "1" });

      expect(res.status).to.equal(200);
      expect(res.body.data.items.map((t) => t.description)).to.deep.equal([
        "Mid groceries",
        "Big groceries",
        "Small groceries",
      ]);
      expect(res.body.data.items[0]).to.include.keys("transaction_id", "date", "amount", "category", "confidence", "stars");
    });

    it("lists forecasts open to match for a transaction", async () => {
      const res = await available({ type: "transaction", itemId: "1" });

      expect(res.status).to.equal(200);
      expect(res.body.data.items).to.have.lengthOf(1);
      expect(res.body.data.items[0]).to.include({ category: "Groceries", frequency: "monthly" });
      expect(res.body.data.items[0]).to.include.keys("forecast_id", "forecasted_amount", "notes");
    });
  });

  describe(`category notes at ${BASE}/:month/category-notes`, () => {
    const notesUrl = `${BASE}/${MONTH}/category-notes`;

    it("returns an empty list before any note is saved", async () => {
      const res = await request(app).get(notesUrl);

      expect(res.status).to.equal(200);
      expect(res.body.data).to.deep.equal([]);
    });

    it("saves a note and reads it back", async () => {
      const put = await request(app).put(notesUrl).send({ category: "Groceries", notes: "Costco run" });
      expect(put.status).to.equal(200);
      expect(put.body.data.note).to.include({ category: "Groceries", notes: "Costco run" });

      const res = await request(app).get(notesUrl);
      expect(res.body.data.map((n) => n.notes)).to.deep.equal(["Costco run"]);
    });

    it("returns 400 when category is missing", async () => {
      const res = await request(app).put(notesUrl).send({ notes: "x" });

      expect(res.status).to.equal(400);
      expect(res.body.error.message).to.include("category is required");
    });

    it("returns 400 when notes is missing", async () => {
      const res = await request(app).put(notesUrl).send({ category: "Groceries" });

      expect(res.status).to.equal(400);
      expect(res.body.error.message).to.include("notes is required");
    });
  });

  describe(`POST ${BASE}/match`, () => {
    it("returns 400 when the transaction id is missing", async () => {
      const res = await request(app).post(`${BASE}/match`).send({ forecastItemId: 1 });

      expect(res.status).to.equal(400);
      expect(res.body.success).to.equal(false);
    });
  });
});
