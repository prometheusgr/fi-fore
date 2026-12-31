const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const {
  servicesFor,
  databaseFor,
} = require("../dist/core/requestServices");
const {
  createHouseholdContextMiddleware,
} = require("../dist/middleware/householdContext");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * servicesFor(req) is the single accessor route handlers use instead of the
 * module-level getService(). It returns the per-request container when the
 * household middleware put one there (server mode), and the process singleton
 * otherwise (desktop) — so converting a route file changes where the service
 * reference comes from without changing desktop behavior at all.
 */
describe("servicesFor(req)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `req-services-${process.pid}-${Date.now()}`
  );
  const householdsRoot = path.join(sandbox, "households");
  let previousTestDbPath;

  before(async () => {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    // The desktop singleton container, as server.ts sets it up.
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
    await DatabaseManager.getInstance().waitUntilReady();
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

  it("falls back to the singleton container when no middleware ran (desktop)", () => {
    const req = {};

    expect(servicesFor(req)).to.equal(ServiceContainer.getInstance());
  });

  it("resolves the same service the module-level getService would (desktop)", () => {
    const { getService } = require("../dist/core/ServiceContainer");

    expect(servicesFor({}).get("accountService")).to.equal(
      getService("accountService")
    );
  });

  it("returns the per-request container when the middleware attached one", async () => {
    fs.mkdirSync(path.join(householdsRoot, "alpha"), { recursive: true });
    const middleware = createHouseholdContextMiddleware();
    let seenInHandler;
    let attached;

    const app = express();
    app.use((req, _res, next) => {
      req.auth = { householdId: "alpha" };
      next();
    });
    app.use(middleware);
    app.get("/probe", (req, res) => {
      attached = req.services;
      seenInHandler = servicesFor(req);
      res.sendStatus(204);
    });

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    try {
      await fetch(`http://127.0.0.1:${server.address().port}/probe`);
    } finally {
      server.close();
    }

    expect(seenInHandler).to.equal(attached);
    expect(seenInHandler).to.not.equal(ServiceContainer.getInstance());
  });

  it("databaseFor falls back to the desktop singleton when no middleware ran", () => {
    expect(databaseFor({})).to.equal(DatabaseManager.getInstance());
  });

  it("databaseFor returns the household's connection in server mode", async () => {
    fs.mkdirSync(path.join(householdsRoot, "theta"), { recursive: true });
    const app = express();
    app.use((req, _res, next) => {
      req.auth = { householdId: "theta" };
      next();
    });
    app.use(createHouseholdContextMiddleware());
    // A handler doing raw SQL, as POST /transactions does.
    app.get("/raw", async (req, res) => {
      const rows = await databaseFor(req).allAsync("SELECT COUNT(*) AS n FROM transactions");
      res.json({
        n: rows[0].n,
        isHouseholdDb: databaseFor(req) !== DatabaseManager.getInstance(),
      });
    });

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    let body;
    try {
      body = await fetch(`http://127.0.0.1:${server.address().port}/raw`).then((r) =>
        r.json()
      );
    } finally {
      server.close();
    }

    expect(body.isHouseholdDb).to.equal(true);
    expect(body.n).to.equal(0);
  });

  it("reads the household's data, not the desktop database", async () => {
    fs.mkdirSync(path.join(householdsRoot, "zeta"), { recursive: true });

    // An account that exists only in the desktop database.
    const desktopResult = await ServiceContainer.getInstance()
      .get("accountService")
      .createAccount("Desktop Only", "cash");
    expect(desktopResult.success, desktopResult.message).to.equal(true);

    const app = express();
    app.use((req, _res, next) => {
      req.auth = { householdId: "zeta" };
      next();
    });
    app.use(createHouseholdContextMiddleware());
    // Exactly the shape a converted route handler uses.
    app.get("/accounts", async (req, res) => {
      const accounts = await servicesFor(req)
        .get("accountService")
        .getAllAccounts();
      res.json(accounts.map((a) => a.name));
    });

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    let names;
    try {
      names = await fetch(
        `http://127.0.0.1:${server.address().port}/accounts`
      ).then((r) => r.json());
    } finally {
      server.close();
    }

    expect(names).to.not.include("Desktop Only");
  });
});
