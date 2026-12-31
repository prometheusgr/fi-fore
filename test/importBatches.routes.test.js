const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1114: the import result's Undo posts here, against the request's household.
describe("import batch undo route (#1114)", () => {
  let householdDb;
  let household;
  let app;

  const importRows = () =>
    household
      .get("transactionService")
      .importTransactions(["date,account,description,amount,category", "2026-02-01,Route Checking,Rent,-900,Misc"].join("\n"));

  before(async () => {
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("import-batches-route"));
    await householdDb.waitUntilReady();
    household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/importBatches").default);
    app.use(errorHandler);
  });

  after(async () => {
    await householdDb.close();
  });

  it("removes the import's rows and says how many", async () => {
    const { importBatchId } = await importRows();

    const res = await request(app).post(`/api/import-batches/${importBatchId}/undo`);

    expect(res.status).to.equal(200);
    expect(res.body.data).to.deep.equal({ removed: 1, kept: 0 });
    expect((await householdDb.allAsync("SELECT id FROM transactions")).length).to.equal(0);
  });

  it("answers 409 for an import already undone", async () => {
    const { importBatchId } = await importRows();
    await request(app).post(`/api/import-batches/${importBatchId}/undo`);

    const res = await request(app).post(`/api/import-batches/${importBatchId}/undo`);

    expect(res.status).to.equal(409);
    expect(res.body.error.message).to.equal("This import was already undone.");
  });

  it("answers 404 for an unknown import and 400 for a malformed id", async () => {
    expect((await request(app).post("/api/import-batches/999999/undo")).status).to.equal(404);
    expect((await request(app).post("/api/import-batches/abc/undo")).status).to.equal(400);
  });
});
