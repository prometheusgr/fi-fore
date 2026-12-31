const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const labelRoutes = require("../dist/routes/labels").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #2288: the bulk label endpoint and its restore. */
describe("Bulk label routes (#2288)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;

  const addTransaction = async (description) => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', ?, -50, 'Home') RETURNING id",
      [description],
    );
    return row.id;
  };

  before(async () => {
    dbPath = getTestDatabasePath("label-bulk-routes");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", labelRoutes);
    app.use(errorHandler);
  });

  after(async () => {
    await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  it("adds a label to many transactions, then restores them", async () => {
    const ids = [await addTransaction("Lumber"), await addTransaction("Paint")];
    const add = await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids, action: "add", label: "Renovation" });
    expect(add.status).to.equal(200);
    expect(add.body.data.changed).to.equal(2);
    const read = await request(app).get(`/api/transactions/${ids[0]}/labels`);
    expect(read.body.data.labels).to.deep.equal(["Renovation"]);
    const restore = await request(app).post("/api/labels/bulk/restore").send({ kind: "transaction", previous: add.body.data.previous });
    expect(restore.status).to.equal(200);
    const after = await request(app).get(`/api/transactions/${ids[0]}/labels`);
    expect(after.body.data.labels).to.deep.equal([]);
  });

  it("removes a label", async () => {
    const id = await addTransaction("Nails");
    await request(app).put(`/api/transactions/${id}/labels`).send({ labels: ["Renovation", "Rental"] });
    const res = await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids: [id], action: "remove", label: "Renovation" });
    expect(res.status).to.equal(200);
    expect(res.body.data.changed).to.equal(1);
  });

  it("answers 400 for no ids, a bad action or kind, and 404 for an unknown row", async () => {
    const none = await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids: [], action: "add", label: "X" });
    expect(none.status).to.equal(400);
    const action = await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids: [1], action: "toggle", label: "X" });
    expect(action.status).to.equal(400);
    const kind = await request(app).post("/api/labels/bulk").send({ kind: "account", ids: [1], action: "add", label: "X" });
    expect(kind.status).to.equal(400);
    const unknown = await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids: [999999], action: "add", label: "X" });
    expect(unknown.status).to.equal(404);
  });
});
