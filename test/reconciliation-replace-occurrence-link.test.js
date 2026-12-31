// #2681: linking to a plan item occurrence that already holds a transaction asks Replace or Keep both.

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const reconciliationRoutes = require("../dist/routes/reconciliation").default;

describe("Replace or keep a plan item occurrence's link (#2681)", function () {
  this.timeout(30000);

  let dbPath, dbManager, app, repo;
  let forecastId, oldId, newId, aprilId;

  const ids = async () => (await repo.getMatchesByForecastItem(forecastId)).map((m) => m.transaction_id).sort();

  before(async () => {
    dbPath = getTestDatabasePath("replace-occurrence-link");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const services = ServiceContainer.forDatabase(dbManager);
    repo = services.get("reconciliationRepository");

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = services;
      next();
    });
    app.use("/api/reconciliation/data", reconciliationRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);

    await services.get("accountService").createAccount("Test Checking", "cash");
    await services
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          "2026-03-02,Test Checking,Wrong charge,-40.00,Phone\n" +
          "2026-03-20,Test Checking,Phone bill,-55.00,Phone\n" +
          "2026-04-20,Test Checking,Phone bill April,-55.00,Phone",
      );
    const all = await services.get("transactionRepository").getAllTransactions({});
    const byDescription = (d) => all.find((t) => t.description === d).id;
    oldId = byDescription("Wrong charge");
    newId = byDescription("Phone bill");
    aprilId = byDescription("Phone bill April");
    forecastId = (
      await services.get("forecastService").createForecastItem({ category: "Phone", amount: -55, frequency: "monthly", notes: "Phone" })
    ).id;
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await repo.createMatch(forecastId, oldId, "manual", undefined, undefined, "2026-03", "2026-03");
    await repo.createMatch(forecastId, aprilId, "manual", undefined, undefined, "2026-04", "2026-04");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  it("check-alignment names the transactions already on that occurrence, not other months'", async () => {
    const res = await request(app)
      .post("/api/reconciliation/data/check-alignment")
      .send({ forecastItemId: forecastId, transactionId: newId, occurrenceMonth: "2026-03" });

    expect(res.status).to.equal(200);
    expect(res.body.data.existingLinks).to.deep.equal([
      { transactionId: oldId, description: "Wrong charge", date: "2026-03-02", amount: -40 },
    ]);
  });

  it("check-alignment leaves out the transaction being linked", async () => {
    const res = await request(app)
      .post("/api/reconciliation/data/check-alignment")
      .send({ forecastItemId: forecastId, transactionId: oldId, occurrenceMonth: "2026-03" });

    expect(res.body.data.existingLinks).to.deep.equal([]);
  });

  it("check-alignment falls back to the transaction's month for the occurrence", async () => {
    const res = await request(app)
      .post("/api/reconciliation/data/check-alignment")
      .send({ forecastItemId: forecastId, transactionId: newId });

    expect(res.body.data.existingLinks.map((l) => l.transactionId)).to.deep.equal([oldId]);
  });

  it("match with replaceExisting unlinks the occurrence's other transaction only", async () => {
    const res = await request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId: forecastId, transactionId: newId, occurrenceMonth: "2026-03", replaceExisting: true });

    expect(res.status).to.equal(200);
    expect(await ids()).to.deep.equal([newId, aprilId].sort());
  });

  it("match without replaceExisting keeps both", async () => {
    const res = await request(app)
      .post("/api/reconciliation/data/match")
      .send({ forecastItemId: forecastId, transactionId: newId, occurrenceMonth: "2026-03" });

    expect(res.status).to.equal(200);
    expect(await ids()).to.deep.equal([oldId, newId, aprilId].sort());
  });
});
