const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { ValidationError } = require("../dist/errors/AppError");
const forecastRoutes = require("../dist/routes/forecast").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/**
 * #375: Create Forecast from a transaction must not report success when the
 * match step fails, and must not leave an unmatched duplicate forecast behind.
 */
describe("POST /api/forecast/items with transaction_id when matching fails (#375)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let container;
  let forecastService;
  let app;
  let matchError;
  let deleteError;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-create-match-failure");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    forecastService = container.get("forecastService");
    container.override("reconciliationService", {
      matchTransactionToForecast: async () => {
        throw matchError;
      },
    });
    container.override(
      "forecastService",
      Object.assign(Object.create(forecastService), {
        deleteForecastItem: async (id) => {
          if (deleteError) throw deleteError;
          return forecastService.deleteForecastItem(id);
        },
      }),
    );

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", forecastRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  beforeEach(() => {
    matchError = new Error("database is locked");
    deleteError = null;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const createFromTransaction = () =>
    request(app).post("/api/forecast/items").send({
      category: "Groceries",
      amount: -75,
      frequency: "monthly",
      transaction_id: 42,
    });

  const forecastCount = async () => (await forecastService.getAllForecastItems()).length;

  it("responds with a 500 that hides the internal error and keeps no forecast (#2687)", async () => {
    const before = await forecastCount();

    const res = await createFromTransaction();

    expect(res.status).to.equal(500);
    expect(res.body.success).to.equal(false);
    expect(res.body.error.message).to.equal("Something went wrong. Try again.");
    expect(await forecastCount()).to.equal(before);
  });

  it("keeps the match error's status", async () => {
    matchError = new ValidationError("transaction is already reviewed");

    const res = await createFromTransaction();

    expect(res.status).to.equal(400);
    expect(res.body.error.message).to.equal(
      "couldn't match it to the transaction (transaction is already reviewed), so nothing was saved",
    );
  });

  it("answers 500 without the internal error when the rollback fails too (#2687)", async () => {
    deleteError = new Error("disk I/O error");

    const res = await createFromTransaction();

    expect(res.status).to.equal(500);
    expect(res.body.error.message).to.equal("Something went wrong. Try again.");
  });
});
