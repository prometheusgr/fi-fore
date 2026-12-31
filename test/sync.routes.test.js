const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("POST /api/sync (#2282)", function () {
  this.timeout(30000);
  let app;
  let dbManager;
  let container;
  let syncResult;

  beforeEach(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("sync-routes"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);

    syncResult = {
      accounts: [
        { accountId: 1, status: "connected", imported: 5, duplicates: 0, invalid: 0 },
        { accountId: 2, status: "connected", imported: 3, duplicates: 1, invalid: 0 },
        { accountId: 3, status: "error", imported: 0, duplicates: 0, invalid: 0, error: "timeout" },
      ],
      window: { from: "2026-12-01", to: "2026-12-24" },
    };

    container.override("simpleFinSyncService", {
      sync: async () => syncResult,
    });

    app = express();
    app.use(express.json());
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  afterEach(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  it("returns imported count and connected account count", async function () {
    const res = await request(app).post("/api/sync").expect(200);
    expect(res.body).to.deep.equal({
      success: true,
      data: { imported: 8, accounts: 2, skipped: false, held: false },
    });
  });

  it("reports skipped when the sync was recently done", async function () {
    syncResult = { accounts: [], skipped: { lastSyncedAt: "2026-12-24 10:00:00" } };
    const res = await request(app).post("/api/sync").expect(200);
    expect(res.body.data.skipped).to.equal(true);
  });

  it("reports held when the usage guard blocks the sync", async function () {
    syncResult = { accounts: [], held: { reason: "too many requests", retryAfter: "2026-12-25 00:00:00" } };
    const res = await request(app).post("/api/sync").expect(200);
    expect(res.body.data.held).to.equal(true);
    expect(res.body.data.imported).to.equal(0);
  });

  it("returns zero when no accounts synced", async function () {
    syncResult = { accounts: [] };
    const res = await request(app).post("/api/sync").expect(200);
    expect(res.body.data).to.deep.equal({ imported: 0, accounts: 0, skipped: false, held: false });
  });

  it("rejects in the sample household", async function () {
    const sampleApp = express();
    sampleApp.use(express.json());
    sampleApp.use((req, _res, next) => {
      req.isSampleHousehold = true;
      next();
    });
    delete require.cache[routePath];
    sampleApp.use("/api", require(routePath).default);
    sampleApp.use(require("../dist/middleware/errorHandler").errorHandler);
    const res = await request(sampleApp).post("/api/sync").expect(409);
    expect(res.body.success).to.equal(false);
  });

  it("returns 500 when the sync service throws", async function () {
    container.override("simpleFinSyncService", {
      sync: async () => { throw new Error("SimpleFIN unreachable"); },
    });
    const res = await request(app).post("/api/sync").expect(500);
    expect(res.body.success).to.equal(false);
  });
});
