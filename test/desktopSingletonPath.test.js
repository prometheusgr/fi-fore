const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");

const accountRoutes = require("../dist/routes/accounts").default;
const transactionRoutes = require("../dist/routes/transactions").default;
const { errorHandler } = require("../dist/middleware/errorHandler");
const {
  servicesFor,
  databaseFor,
} = require("../dist/core/requestServices");
const {
  ServiceContainer,
  getService,
} = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * The other half of Epic 02's guarantee: the desktop/Electron path must still
 * resolve through the process singleton exactly as it did before the route
 * conversion.
 *
 * Epic 02 moved every route off the module-level getService(), and the whole
 * claim that it is a no-op for desktop rests on servicesFor()/databaseFor()
 * falling back to the singleton when no household middleware has run. These
 * tests pin that fallback against the real routers, mounted the way the desktop
 * server mounts them — with no household middleware in front.
 */
describe("desktop path still resolves through the singleton", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `desktop-singleton-${process.pid}-${Date.now()}`
  );
  let previousTestDbPath;
  let server;
  let base;

  before(async () => {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");

    // Exactly how server.ts wires the desktop app: singleton container,
    // singleton database, and no household middleware anywhere.
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
    await DatabaseManager.getInstance().waitUntilReady();

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use("/api", accountRoutes);
    app.use("/api", transactionRoutes);
    app.use(errorHandler);

    server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) server.close();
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

  async function call(method, urlPath, payload) {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // HTML response.
    }
    return { status: res.status, json, text };
  }

  it("resolves the identical service instance the old getService() returned", () => {
    // Not merely an equivalent instance — the same object. Services are
    // singletons within a container, so anything else would mean the desktop
    // app had started building a second parallel graph.
    const keys = [
      "accountService",
      "transactionService",
      "forecastService",
      "reconciliationService",
      "userPreferenceService",
    ];

    for (const key of keys) {
      expect(servicesFor({}).get(key), key).to.equal(getService(key));
    }
  });

  it("resolves the singleton container and database with no middleware", () => {
    expect(servicesFor({})).to.equal(ServiceContainer.getInstance());
    expect(databaseFor({})).to.equal(DatabaseManager.getInstance());
  });

  it("serves a write and read back through the singleton database", async () => {
    const created = await call("POST", "/api/accounts", {
      name: "Desktop Checking",
      account_type: "cash",
    });
    expect(created.status).to.be.below(400, created.text);

    const listed = await call("GET", "/api/accounts");
    expect(listed.text).to.include("Desktop Checking");

    // The row is in the singleton database, which is what the desktop app opens.
    const accounts = await getService("accountService").getAllAccounts();
    expect(accounts.map((a) => a.name)).to.include("Desktop Checking");
  });

  it("returns an id that resolves in the singleton database", async () => {
    // The desktop counterpart of the POST /transactions id regression: on this
    // path the id must come back from the singleton, since that is the only
    // database there is.
    const created = await call("POST", "/api/transactions", {
      date: "2026-09-03",
      account: "Desktop Checking",
      description: "DESKTOP-COFFEE",
      amount: -4.75,
      category: "Groceries",
    });
    expect(created.status).to.be.below(400, created.text);

    const id =
      created.json?.data?.transaction?.id ?? created.json?.transaction?.id;
    expect(id, `no id in ${created.text}`).to.be.a("number");

    const row = await ServiceContainer.getInstance()
      .get("transactionRepository")
      .getById(id);
    expect(row).to.exist;
    expect(row.description).to.equal("DESKTOP-COFFEE");
  });

  it("opens no household databases while serving the desktop path", () => {
    // If a route had acquired household context on its own, a household
    // instance would have been registered. None should exist.
    expect(DatabaseManager.getOpenHouseholdIds()).to.deep.equal([]);
  });
});
