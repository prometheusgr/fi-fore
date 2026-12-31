const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("GET /api/forecast/card-choices: the plan form's Pays card (#2731)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;
  let visaId;
  let itemId;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-card-choices");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Visa', 'credit')");
    visaId = Number((await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'Visa'"))[0].id);
    itemId = (await container.get("forecastService").createForecastItem({ category: "Bills", amount: -300, frequency: "monthly", account_type: "cash", card_account_id: visaId })).id;

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", forecastRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  it("lists the cards and the one an item pays", async () => {
    const response = await request(app).get(`/api/forecast/card-choices?item=${itemId}`);

    expect(response.status).to.equal(200);
    expect(response.body.data).to.deep.equal({ cards: [{ id: visaId, name: "Visa" }], pays: visaId, paysEveryCard: false });
  });

  it("lists the cards alone for a new item", async () => {
    const response = await request(app).get("/api/forecast/card-choices");

    expect(response.body.data).to.deep.equal({ cards: [{ id: visaId, name: "Visa" }], pays: null, paysEveryCard: false });
  });

  it("reads a new item's words from the form as it stands", async () => {
    const response = await request(app).get("/api/forecast/card-choices").query({ category: "Bills", notes: "Credit Card Payment", account_type: "cash", amount: "-300" });

    expect(response.body.data).to.deep.equal({ cards: [{ id: visaId, name: "Visa" }], pays: visaId, paysEveryCard: false });
  });

  it("shows None, not every card, for words naming a card that no longer exists (#2753)", async () => {
    const response = await request(app).get("/api/forecast/card-choices").query({ category: "Card payment", notes: "Discover", account_type: "cash", amount: "-300" });

    expect(response.body.data).to.deep.equal({ cards: [{ id: visaId, name: "Visa" }], pays: null, paysEveryCard: false });
  });

  it("refuses an item id that is not a number", async () => {
    const response = await request(app).get("/api/forecast/card-choices?item=abc");

    expect(response.status).to.equal(400);
  });

  it("answers 404 for an item that does not exist", async () => {
    const response = await request(app).get("/api/forecast/card-choices?item=999999");

    expect(response.status).to.equal(404);
  });
});
