const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { parseUpdateCheckEnabled, UPDATE_CHECK_PREFERENCE_KEY } = require("../dist/utils/updateCheckPreference");
const { shouldStartUpdateCheck, readUpdateCheckPreference } = require("../dist/electron/updateCheckDecision");
const { createSampleHouseholdMiddleware } = require("../dist/middleware/sampleHouseholdContext");
const { renderWhatLeavesView } = require("../dist/views/WhatLeavesView");
const setupHub = require("../dist/routes/setupHub").default;
const { errorHandler } = require("../dist/middleware/errorHandler");

const INSTALLED = { dir: "C:/profile", isolated: false };
const SCRATCH = { dir: "C:/scratch", isolated: true };

describe("update check switch (#1884)", function () {
  this.timeout(15000);

  describe("preference", () => {
    it("is on until someone turns it off", () => {
      expect(parseUpdateCheckEnabled(null)).to.equal(true);
      expect(parseUpdateCheckEnabled("true")).to.equal(true);
      expect(parseUpdateCheckEnabled("false")).to.equal(false);
    });
  });

  describe("startup decision", () => {
    it("starts the check for a packaged installed app with the switch on", () => {
      expect(shouldStartUpdateCheck(INSTALLED, true, null)).to.deep.equal({ start: true });
    });

    it("starts no check, so setupAutoUpdater never runs, with the switch off", () => {
      const decision = shouldStartUpdateCheck(INSTALLED, true, "false");
      expect(decision.start).to.equal(false);
      expect(decision.reason).to.match(/switched off/);
    });

    it("keeps the existing guards for test launches and unpackaged runs", () => {
      expect(shouldStartUpdateCheck(SCRATCH, true, null).start).to.equal(false);
      expect(shouldStartUpdateCheck(INSTALLED, false, null).start).to.equal(false);
    });
  });

  describe("row copy", () => {
    it("on: a checked switch and the next-launch note", () => {
      const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false, updateCheckEnabled: true });
      expect(html).to.match(/<input[^>]*type="checkbox"[^>]*checked/);
      expect(html).to.include("Check for updates when fi-fore starts");
      expect(html).to.include("takes effect the next time fi-fore starts");
    });

    it("off: an unchecked switch and the downloads-page copy", () => {
      const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false, updateCheckEnabled: false });
      expect(html).to.not.match(/<input[^>]*type="checkbox"[^>]*checked/);
      expect(html).to.include("Off: fi-fore contacts no host on its own. Check the downloads page for new versions.");
    });

    it("names its scope: this app on this computer (#2004)", () => {
      const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false, updateCheckEnabled: true });
      expect(html).to.include("Check for updates when fi-fore starts (this app, on this computer)");
    });

    it("has no switch in the sample household, where it would change the real app (#2004)", () => {
      const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false, updateCheckEnabled: true, inSample: true });
      expect(html).to.not.include('data-testid="update-check-switch"');
      expect(html).to.include('data-testid="destination-update-check"');
    });

    it("has no switch on a self-hosted server", () => {
      const html = renderWhatLeavesView({ desktop: false, simpleFinConnected: false, updateCheckEnabled: true });
      expect(html).to.not.include("Check for updates when fi-fore starts");
    });
  });

  describe("route", () => {
    let db;
    let app;

    before(async () => {
      db = DatabaseManager.getTestInstance(getTestDatabasePath("update-check-switch"));
      await db.waitUntilReady();
      const container = ServiceContainer.forDatabase(db);
      app = express();
      app.use(express.urlencoded({ extended: true }));
      app.use((req, _res, next) => {
        req.services = container;
        next();
      });
      app.use("/api", setupHub);
      app.use(errorHandler);
    });

    after(async () => {
      if (db) await db.close();
    });

    it("saves off when the unchecked box posts nothing, and on when it posts true", async () => {
      const prefs = () => ServiceContainer.forDatabase(db).get("userPreferenceService").getPreference(UPDATE_CHECK_PREFERENCE_KEY);
      let res = await request(app).post("/api/what-leaves/update-check").type("form").send({}).expect(200);
      expect(res.text).to.include("Off: fi-fore contacts no host on its own");
      expect(await prefs()).to.equal("false");
      expect((await request(app).get("/api/what-leaves")).text).to.not.match(/<input[^>]*type="checkbox"[^>]*checked/);
      res = await request(app).post("/api/what-leaves/update-check").type("form").send({ enabled: "true" }).expect(200);
      expect(res.text).to.include("On: fi-fore asks fi-fore.com");
      expect((await request(app).get("/api/what-leaves")).text).to.match(/<input[^>]*type="checkbox"[^>]*checked/);
      expect(await prefs()).to.equal("true");
    });
  });

  describe("the store main.ts reads (#2076)", function () {
    const sandbox = path.join(process.cwd(), "test", "data", `update-check-store-${process.pid}-${Date.now()}`);
    let previousTestDbPath;
    let app;

    before(async () => {
      fs.mkdirSync(sandbox, { recursive: true });
      previousTestDbPath = process.env.TEST_DB_PATH;
      process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
      ServiceContainer.getInstance().clearAll();
      ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
      await DatabaseManager.getInstance().waitUntilReady();
      app = express();
      app.use(express.urlencoded({ extended: true }));
      app.use("/api", setupHub);
      app.use(errorHandler);
    });

    after(async () => {
      await DatabaseManager.closeAll();
      ServiceContainer.getInstance().clearAll();
      if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
      else process.env.TEST_DB_PATH = previousTestDbPath;
      try {
        fs.rmSync(sandbox, { recursive: true, force: true });
      } catch {
        // Windows may still hold a handle; the directory is disposable.
      }
    });

    it("desktop: the value the switch saves is the value main.ts reads", async () => {
      await request(app).post("/api/what-leaves/update-check").type("form").send({}).expect(200);
      expect(await readUpdateCheckPreference()).to.equal("false");
      await request(app).post("/api/what-leaves/update-check").type("form").send({ enabled: "true" }).expect(200);
      expect(await readUpdateCheckPreference()).to.equal("true");
    });

    it("sample open: a switch change is refused, never written where main.ts cannot see it", async () => {
      const sampleDb = DatabaseManager.getTestInstance(path.join(sandbox, "sample.sqlite"));
      await sampleDb.waitUntilReady();
      const samples = { isOpen: () => true, sampleDatabaseFor: () => sampleDb };
      const sampleApp = express();
      sampleApp.use(express.urlencoded({ extended: true }));
      sampleApp.use(createSampleHouseholdMiddleware(samples));
      sampleApp.use("/api", setupHub);
      sampleApp.use(errorHandler);
      await request(sampleApp).post("/api/what-leaves/update-check").type("form").send({}).expect(409);
      expect(await readUpdateCheckPreference()).to.equal("true");
    });
  });
});
