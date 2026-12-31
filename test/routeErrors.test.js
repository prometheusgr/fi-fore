const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// Every method rejects; `then` stays undefined so awaiting the service itself is safe.
function failingService() {
  return new Proxy(
    {},
    {
      get: (_target, prop) =>
        prop === "then"
          ? undefined
          : async () => {
              throw new Error("SQLITE_BUSY: internal detail");
            },
    },
  );
}

const htmx = { "HX-Request": "true" };
const ALERT = 'class="alert alert-error" role="alert" data-testid="request-error"';

describe("routes forward throws to errorHandler (#1646)", function () {
  let dbManager;
  let container;
  let originalConsoleError;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("route-errors"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
  });

  beforeEach(function () {
    container.clearAll();
    container.initialize(dbManager);
    originalConsoleError = console.error;
    console.error = () => {};
  });

  afterEach(function () {
    console.error = originalConsoleError;
    container.clearAll();
    container.initialize(dbManager);
  });

  after(async function () {
    container.clearAll();
    await dbManager.close();
  });

  function appWith(router) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.dbManager = dbManager;
      next();
    });
    app.use("/api", router);
    app.use(errorHandler);
    return app;
  }

  describe("routes/forecast", function () {
    const { default: forecastRoutes } = require("../dist/routes/forecast");

    it("answers a failed Forecast page htmx load with the standard alert and 500", async function () {
      container.override("forecastService", failingService());
      const res = await request(appWith(forecastRoutes)).get("/api/forecasts").set(htmx);
      expect(res.status).to.equal(500);
      expect(res.text).to.include(ALERT);
      expect(res.text).to.not.include("SQLITE_BUSY");
    });

    it("answers a failed plan items htmx load with the standard alert and 500", async function () {
      container.override("forecastService", failingService());
      const res = await request(appWith(forecastRoutes)).get("/api/forecasts").set(htmx);
      expect(res.status).to.equal(500);
      expect(res.text).to.include(ALERT);
    });

    it("keeps the JSON error shape for a failed API call, without the internal detail (#2687)", async function () {
      container.override("forecastService", failingService());
      const res = await request(appWith(forecastRoutes)).get("/api/forecast/items");
      expect(res.status).to.equal(500);
      expect(res.body).to.deep.equal({
        success: false,
        error: { message: "Something went wrong. Try again.", code: "INTERNAL_ERROR" },
      });
    });

    it("keeps a ValidationError's 400 for a bad item id", async function () {
      const res = await request(appWith(forecastRoutes))
        .patch("/api/forecast/items/abc/category")
        .send({ category: "Food" });
      expect(res.status).to.equal(400);
      expect(res.body.error.code).to.equal("VALIDATION_ERROR");
    });
  });

  describe("routes/transactions", function () {
    const { default: transactionRoutes } = require("../dist/routes/transactions");

    it("answers a failed Transactions htmx load with the standard alert and 500", async function () {
      container.override("transactionService", failingService());
      const res = await request(appWith(transactionRoutes)).get("/api/transactions").set(htmx);
      expect(res.status).to.equal(500);
      expect(res.text).to.include(ALERT);
    });
  });

  describe("routes/categories", function () {
    const { default: categoryRoutes } = require("../dist/routes/categories");

    it("answers a failed Categories htmx load with the standard alert and 500 (#2477)", async function () {
      container.override("categoryService", failingService());
      const res = await request(appWith(categoryRoutes)).get("/api/categories").set(htmx);
      expect(res.status).to.equal(500);
      expect(res.type).to.equal("text/html");
      expect(res.text).to.include(ALERT);
    });

    it("keeps the JSON error shape for a failed category list", async function () {
      container.override("categoryService", failingService());
      const res = await request(appWith(categoryRoutes)).get("/api/categories/list");
      expect(res.status).to.equal(500);
      expect(res.body.error.code).to.equal("INTERNAL_ERROR");
    });

    it("keeps the quick-create fallback copy so a JSON 500 hides internals", async function () {
      container.override("categoryService", failingService());
      const res = await request(appWith(categoryRoutes)).post("/api/categories/quick").send({ name: "Food" });
      expect(res.status).to.equal(500);
      expect(res.body).to.deep.equal({ success: false, message: "Error creating category" });
    });
  });
});
