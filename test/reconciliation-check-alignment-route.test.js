// Own container on req.services: other files that rebuild dist or clear the singleton can't leak in (#1562).

const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

describe("Reconciliation Check-Alignment Route", function () {
  let dbManager, app;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("check-alignment"));
    await dbManager.waitUntilReady();
    const services = ServiceContainer.forDatabase(dbManager);

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = services;
      next();
    });
    app.use("/api/reconciliation/data", reconciliationRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);

    // Clean up any existing seed data before inserting test data
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("DELETE FROM accounts");

    // Setup test data
    await dbManager.runAsync(`
      INSERT INTO categories (id, name) VALUES (1, 'Amazon Prime')
    `);

    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES (1, 'Test Account', 'cash')
    `);

    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month)
      VALUES (1, 'Amazon Prime', -15.99, 'yearly', '2025-01')
    `);

    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category)
      VALUES (1, '2025-08-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Test Account')) ORDER BY name = 'Test Account' DESC, id LIMIT 1), 'Amazon Prime', -15.99, 'Amazon Prime')
    `);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
  });

  describe("POST /api/reconciliation/data/check-alignment", function () {
    it("should return 200 and alignment data when forecast and transaction exist", async function () {
      const res = await request(app)
        .post("/api/reconciliation/data/check-alignment")
        .send({ forecastItemId: 1, transactionId: 1 })
        .set("Content-Type", "application/json");

      expect(res.status).to.equal(200);
      expect(res.headers["content-type"]).to.match(/application\/json/);
      expect(res.body).to.have.property("success", true);
      expect(res.body).to.have.property("data");
      expect(res.body.data).to.have.property("needsAlignment");
      expect(res.body.data).to.have.property("forecastMonth");
      expect(res.body.data).to.have.property("transactionMonth");
      expect(res.body.data).to.have.property("forecastFrequency");
      expect(res.body.data).to.have.property("forecastCategory");
    });

    it("should return 400 when forecastItemId is missing", async function () {
      const res = await request(app)
        .post("/api/reconciliation/data/check-alignment")
        .send({ transactionId: 1 })
        .set("Content-Type", "application/json");

      expect(res.status).to.equal(400);
      expect(res.body).to.have.property("success", false);
      expect(res.body).to.have.property("error");
      // Error can be string or object with message property
      const errorMsg = typeof res.body.error === 'string' ? res.body.error : res.body.error.message;
      expect(errorMsg).to.include("forecastItemId");
    });

    it("should return 400 when transactionId is missing", async function () {
      const res = await request(app)
        .post("/api/reconciliation/data/check-alignment")
        .send({ forecastItemId: 1 })
        .set("Content-Type", "application/json");

      expect(res.status).to.equal(400);
      expect(res.body).to.have.property("success", false);
      expect(res.body).to.have.property("error");
      // Error can be string or object with message property
      const errorMsg = typeof res.body.error === 'string' ? res.body.error : res.body.error.message;
      expect(errorMsg).to.include("transactionId");
    });

    it("should detect alignment mismatch for yearly forecast", async function () {
      const res = await request(app)
        .post("/api/reconciliation/data/check-alignment")
        .send({ forecastItemId: 1, transactionId: 1 })
        .set("Content-Type", "application/json");

      expect(res.status).to.equal(200);
      expect(res.body.data.needsAlignment).to.be.true;
      expect(res.body.data.forecastMonth).to.equal("2025-01");
      expect(res.body.data.transactionMonth).to.equal("2025-08");
      expect(res.body.data.forecastFrequency).to.equal("yearly");
    });
  });
});
