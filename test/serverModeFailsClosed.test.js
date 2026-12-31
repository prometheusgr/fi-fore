const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");

/**
 * The singleton fallback in requestServices is load-bearing for desktop, but in
 * server mode it is a silent cross-household read: a route the household
 * middleware does not cover would serve the desktop database to an
 * authenticated household, with no error and no log line (issue #161).
 *
 * With an explicit server-mode signal the seam fails closed instead — a missing
 * container becomes a 500 at the seam rather than someone else's data. Desktop
 * keeps the fallback, so nothing about the desktop path changes.
 *
 * These tests toggle the mode through the environment and re-require the
 * modules that read it, so the flag is exercised as the entrypoint sets it.
 */
describe("server mode fails closed (#161)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `server-mode-${process.pid}-${Date.now()}`
  );
  const distPaths = [
    path.resolve(__dirname, "../dist/config/features.js"),
    path.resolve(__dirname, "../dist/core/requestServices.js"),
    path.resolve(__dirname, "../dist/core/householdToday.js"),
    path.resolve(__dirname, "../dist/routes/backup.js"),
  ];
  let previousTestDbPath;
  let previousServerMode;

  /**
   * Drops the cached copies so the next require re-reads process.env.
   *
   * Only the modules listed in `distPaths` are refreshed. Any other module that
   * already imported `Features` or `requestServices` keeps its original,
   * flag-unset bindings — so assert against what this returns, never against a
   * separately-required router, or the assertion exercises a stale copy and
   * passes for the wrong reason.
   */
  function reload() {
    for (const p of distPaths) delete require.cache[p];
    return {
      requestServices: require("../dist/core/requestServices"),
      backupRoutes: require("../dist/routes/backup").default,
    };
  }

  function withServerMode(on) {
    if (on) process.env.FIFORE_SERVER_MODE = "true";
    else delete process.env.FIFORE_SERVER_MODE;
    return reload();
  }

  before(async () => {
    fs.mkdirSync(path.join(sandbox, "households", "alpha"), {
      recursive: true,
    });
    previousTestDbPath = process.env.TEST_DB_PATH;
    previousServerMode = process.env.FIFORE_SERVER_MODE;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.getInstance().waitUntilReady();
    // The desktop app resolves services from the process container, as server.ts sets it up.
    const { ServiceContainer } = require("../dist/core/ServiceContainer");
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
  });

  after(async () => {
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    require("../dist/core/ServiceContainer").ServiceContainer.getInstance().clearAll();
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    if (previousServerMode === undefined) delete process.env.FIFORE_SERVER_MODE;
    else process.env.FIFORE_SERVER_MODE = previousServerMode;
    reload();
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  describe("the Features flag", () => {
    it("is off by default, so desktop is unaffected", () => {
      delete process.env.FIFORE_SERVER_MODE;
      delete require.cache[distPaths[0]];

      expect(require("../dist/config/features").Features.SERVER_MODE).to.equal(
        false
      );
    });

    it("is on when FIFORE_SERVER_MODE=true", () => {
      process.env.FIFORE_SERVER_MODE = "true";
      delete require.cache[distPaths[0]];

      expect(require("../dist/config/features").Features.SERVER_MODE).to.equal(
        true
      );
    });
  });

  describe("servicesFor / databaseFor", () => {
    it("throws instead of serving the desktop container when no middleware ran", () => {
      const { requestServices } = withServerMode(true);

      expect(() => requestServices.servicesFor({})).to.throw(
        /server mode/i
      );
      expect(() => requestServices.databaseFor({})).to.throw(/server mode/i);
    });

    it("still returns an attached container in server mode", () => {
      const { requestServices } = withServerMode(true);
      const container = { get: () => "scoped" };
      const dbManager = { allAsync: () => [] };

      expect(requestServices.servicesFor({ services: container })).to.equal(
        container
      );
      expect(requestServices.databaseFor({ dbManager })).to.equal(dbManager);
    });

    it("keeps the singleton fallback on the desktop path", () => {
      const { requestServices } = withServerMode(false);
      const { ServiceContainer } = require("../dist/core/ServiceContainer");
      const { DatabaseManager } = require("../dist/database/DatabaseManager");

      expect(requestServices.servicesFor({})).to.equal(
        ServiceContainer.getInstance()
      );
      expect(requestServices.databaseFor({})).to.equal(
        DatabaseManager.getInstance()
      );
    });

    it("surfaces as a 500 rather than data when a route is left uncovered", async () => {
      const { requestServices } = withServerMode(true);

      const app = express();
      // Deliberately no household middleware — the #161 scenario.
      app.get("/uncovered", async (req, res) => {
        try {
          const accounts = await requestServices
            .servicesFor(req)
            .get("accountService")
            .getAllAccounts();
          res.json(accounts.map((a) => a.name));
        } catch {
          res.sendStatus(500);
        }
      });

      const server = app.listen(0);
      await new Promise((r) => server.once("listening", r));
      let status;
      try {
        const response = await fetch(
          `http://127.0.0.1:${server.address().port}/uncovered`
        );
        status = response.status;
      } finally {
        server.close();
      }

      expect(status).to.equal(500);
    });
  });

  describe("backup routes key on the flag, not on household context", () => {
    afterEach(() => {
      if (previousServerMode === undefined) delete process.env.FIFORE_SERVER_MODE;
      else process.env.FIFORE_SERVER_MODE = previousServerMode;
      reload();
    });

    async function call(app, method, urlPath, body) {
      const server = app.listen(0);
      await new Promise((r) => server.once("listening", r));
      try {
        const res = await fetch(
          `http://127.0.0.1:${server.address().port}${urlPath}`,
          {
            method,
            headers: { "Content-Type": "application/json" },
            body: body ? JSON.stringify(body) : undefined,
          }
        );
        return { status: res.status, text: await res.text() };
      } finally {
        server.close();
      }
    }

    /** Server mode with NO household context — bad mount order, the #161 gap. */
    function bareServerModeApp(backupRoutes) {
      const app = express();
      app.use(express.json());
      app.use("/api", backupRoutes);
      return app;
    }

    it("refuses status without leaking the database path, even with no household context", async () => {
      const { backupRoutes } = withServerMode(true);

      const { status, text } = await call(
        bareServerModeApp(backupRoutes),
        "GET",
        "/api/backup/status"
      );

      expect(status).to.equal(404);
      expect(text).to.not.include("desktop.sqlite");
    });

    it("refuses an arbitrary destPath with no household context", async () => {
      const { backupRoutes } = withServerMode(true);
      const destPath = path.join(sandbox, "leaked-by-mount-order.sqlite");

      const { status } = await call(
        bareServerModeApp(backupRoutes),
        "POST",
        "/api/backup",
        { destPath }
      );

      expect(status).to.equal(404);
      expect(fs.existsSync(destPath)).to.equal(false);
    });

    it("still serves the desktop app when the flag is off", async () => {
      const { backupRoutes } = withServerMode(false);

      const { status, text } = await call(
        bareServerModeApp(backupRoutes),
        "GET",
        "/api/backup/status"
      );

      expect(status).to.equal(200);
      expect(JSON.parse(text)).to.have.property("schemaVersion");
    });
  });
});
