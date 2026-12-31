const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("page routers moved out of server.ts (#1635)", function () {
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("page-routes"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
  });

  after(async function () {
    container.clearAll();
    await dbManager.close();
  });

  function appWith(mount) {
    const app = express();
    app.use((req, _res, next) => {
      req.dbManager = dbManager;
      next();
    });
    mount(app);
    return app;
  }

  describe("routes/days", function () {
    const { default: daysRoutes } = require("../dist/routes/days");
    const { errorHandler } = require("../dist/middleware/errorHandler");

    it("hands a failed Days page to the error handler, which answers htmx with its alert", async function () {
      container.override("userPreferenceService", { hasCompletedOnboarding: async () => true });
      container.override("daysPageService", {
        getPageData: async () => {
          throw new Error("boom");
        },
      });
      try {
        const app = appWith((app) => app.use(daysRoutes).use(errorHandler));
        const res = await request(app).get("/days").set("HX-Request", "true");
        expect(res.status).to.equal(500);
        expect(res.text).to.include("alert-error");
        expect(res.text).not.to.include("boom");
      } finally {
        container.clearAll();
        container.initialize(dbManager);
      }
    });

    it("sends a household that has not finished onboarding to first run", async function () {
      const res = await request(appWith((app) => app.use(daysRoutes))).get("/days");
      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/first-run");
    });

    it("redirects /months to the Month page", async function () {
      const res = await request(appWith((app) => app.use(daysRoutes))).get("/months?month=2026-03");
      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/api/month");
    });
  });

  describe("routes/scenarios", function () {
    const { default: scenarioRoutes } = require("../dist/routes/scenarios");

    it("renders the Scenarios page", async function () {
      const res = await request(appWith((app) => app.use("/api/scenarios", scenarioRoutes))).get("/api/scenarios");
      expect(res.status).to.equal(200);
      expect(res.headers["content-type"]).to.match(/html/);
    });

    it("sends an old what-if link to What-if with it chosen (#2466)", async function () {
      const res = await request(appWith((app) => app.use("/api/scenarios", scenarioRoutes))).get("/api/scenarios/999999");
      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/api/scenarios?compare=999999");
    });
  });

  describe("routes/reconciliationPages", function () {
    const { default: reconciliationPageRoutes } = require("../dist/routes/reconciliationPages");
    const app = () => appWith((a) => a.use(reconciliationPageRoutes));

    it("rejects a month that is not YYYY-MM", async function () {
      for (const url of ["/api/reconciliation/2026-13", "/api/category-view/nope"]) {
        const res = await request(app()).get(url);
        expect(res.status, url).to.equal(400);
      }
    });

    it("renders the reconciliation page", async function () {
      for (const url of ["/api/reconciliation", "/api/reconciliation/2026-03"]) {
        const res = await request(app()).get(url);
        expect(res.status, url).to.equal(200);
      }
    });

    it("renders the categories section for Days, with the Needs review count out of band (#2336)", async function () {
      const res = await request(app()).get("/api/category-view/2026-03?view=days");
      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="category-view"');
      expect(res.text).to.include('id="days-review-count-slot" hx-swap-oob="true"');
    });
  });

  describe("routes/backup", function () {
    const { default: backupRoutes } = require("../dist/routes/backup");

    it("renders the Backup & Restore page", async function () {
      const res = await request(appWith((app) => app.use("/api", backupRoutes))).get("/api/backup");
      expect(res.status).to.equal(200);
      expect(res.text).to.include("Backup");
    });
  });

  describe("server.ts", function () {
    const source = fs.readFileSync(path.join(__dirname, "..", "src/server.ts"), "utf8");

    it("defines no request handlers apart from the e2e test-support one", function () {
      expect(source.match(/\bapp\.(get|put|patch|delete|param)\(/g)).to.equal(null);
      expect(source.match(/\bapp\.post\(/g)).to.have.length(1);
      expect(source).to.include('"/api/test-support/reset-onboarding"');
    });
  });
});
