/**
 * Real multi-household server mode wires createHouseholdContextMiddleware()
 * across the app's routes (#109).
 *
 * #107 built sessionAuth + /login//logout but deliberately left
 * createHouseholdContextMiddleware() unmounted ahead of the rest of the app
 * (docs/HOUSEHOLD_MEMBER_MODEL.md, "What #107 built"). This test proves the
 * gap is closed: with FIFORE_SERVER_MODE on, an ordinary data route now
 * requires household context instead of silently falling through to
 * whatever the process happened to resolve.
 *
 * Exercises src/server.ts directly (the file both the Electron path and the
 * new production entry point import), toggling env vars and reloading from
 * require.cache, matching test/serverModeFailsClosed.test.js's pattern.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");

describe("household-resolution middleware coverage in server mode (#109)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `server-entrypoint-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;

  let previousEnv;

  /**
   * Drops every cached module under dist/, not a curated list. server.ts's
   * top-level code imports the whole route graph (transactions, accounts,
   * forecast, ...), each of which closes over its own reference to `Features`
   * and `requestServices` at import time. Reloading only a handful of leaf
   * modules leaves those routers holding stale, pre-toggle bindings — the
   * request would still see FIFORE_SERVER_MODE as it was on first import,
   * not as this test just set it — so the whole graph must go.
   */
  function reloadServer() {
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }

    return require("../dist/server");
  }

  before(() => {
    fs.mkdirSync(sandbox, { recursive: true });
  });

  beforeEach(() => {
    previousEnv = {
      FIFORE_SERVER_MODE: process.env.FIFORE_SERVER_MODE,
      FIFORE_DATA_DIR: process.env.FIFORE_DATA_DIR,
      FIFORE_SESSION_SECRET: process.env.FIFORE_SESSION_SECRET,
      NODE_ENV: process.env.NODE_ENV,
      TEST_DB_PATH: process.env.TEST_DB_PATH,
    };
  });

  afterEach(async () => {
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();

    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    // Reloading server.ts re-runs its top-level code, which both constructs
    // DatabaseManager.getInstance() (throws without TEST_DB_PATH) and, unless
    // NODE_ENV === "test", calls startServer() and binds a real port. Force
    // both for the cleanup reload regardless of what the test set or what the
    // ambient environment is, then restore. Without the NODE_ENV pin this
    // hook leaks a listening server per test until ports 3000-3010 exhaust
    // and server.ts's startServer().catch() calls process.exit(1), killing
    // the run mid-suite with no summary.
    const restore = {
      NODE_ENV: process.env.NODE_ENV,
      TEST_DB_PATH: process.env.TEST_DB_PATH,
    };
    process.env.NODE_ENV = "test";
    if (!process.env.TEST_DB_PATH) {
      process.env.TEST_DB_PATH = path.join(sandbox, "cleanup.sqlite");
    }
    reloadServer();
    for (const [key, value] of Object.entries(restore)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  after(() => {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  async function call(app, urlPath) {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const res = await fetch(
        `http://127.0.0.1:${server.address().port}${urlPath}`,
      );
      return { status: res.status, text: await res.text() };
    } finally {
      server.close();
    }
  }

  // Every route group #109 wraps with householdContext, one representative
  // path per group. A gap here (a group left unwrapped by accident) would
  // otherwise only surface as a live cross-household data leak, not a test
  // failure — see #178, filed for the structural version of this problem.
  const coveredRoutes = [
    "/api/accounts",
    "/api/transactions",
    "/api/forecast",
    "/api/statement-balances",
    "/api/accounts/credit",
    "/api/accounts/1",
    "/api/bank-setup",
    "/api/banks/list",
    "/onboarding",
    "/home",
    "/api/home/headline",
    "/api/home/ratio",
    "/api/home/needs-you",
    "/days",
    "/months",
    "/api/scenarios",
    "/api/scenarios/1",
    "/api/reconciliation",
    "/api/reconciliation/2026-01",
    "/api/reconciliation/2026-01/summary",
    "/api/reconciliation/2026-01/notes",
    "/api/month/room",
  ];

  for (const route of coveredRoutes) {
    it(`401s ${route} with no session, in real server mode`, async () => {
      process.env.NODE_ENV = "test";
      process.env.FIFORE_SERVER_MODE = "true";
      process.env.FIFORE_DATA_DIR = sandbox;
      process.env.FIFORE_SESSION_SECRET = "test-secret-does-not-matter-here";
      process.env.TEST_DB_PATH = path.join(sandbox, "desktop-unused.sqlite");

      const { app } = reloadServer();
      const { status } = await call(app, route);

      expect(status).to.equal(401);
    });
  }

  it("401s the server backup view without household context", async () => {
    process.env.NODE_ENV = "test";
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = sandbox;
    process.env.FIFORE_SESSION_SECRET = "test-secret-does-not-matter-here";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-unused.sqlite");

    const { app } = reloadServer();
    const { status } = await call(app, "/api/backup");

    expect(status).to.equal(401);
  });

  it("still serves the route normally on the desktop path (flag off)", async () => {
    process.env.NODE_ENV = "test";
    delete process.env.FIFORE_SERVER_MODE;
    delete process.env.FIFORE_DATA_DIR;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");

    const { app, dbManager } = reloadServer();
    await dbManager.waitUntilReady();
    const { status } = await call(app, "/api/accounts");

    expect(status).to.equal(200);
  });

  it("sends Credit View's old path to Accounts on the desktop path, ahead of /accounts/:id (#2471)", async () => {
    process.env.NODE_ENV = "test";
    delete process.env.FIFORE_SERVER_MODE;
    delete process.env.FIFORE_DATA_DIR;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-credit-view.sqlite");

    const { app, dbManager } = reloadServer();
    await dbManager.waitUntilReady();
    const res = await request(app).get("/api/accounts/credit");

    expect(res.status).to.equal(302);
    expect(res.headers.location).to.equal("/api/accounts");
  });

  it("refuses a cross-site write on the desktop path (#1629)", async () => {
    process.env.NODE_ENV = "test";
    delete process.env.FIFORE_SERVER_MODE;
    delete process.env.FIFORE_DATA_DIR;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-csrf.sqlite");

    const { app, dbManager } = reloadServer();
    await dbManager.waitUntilReady();
    const res = await request(app)
      .post("/api/accounts")
      .set("Origin", "https://evil.example")
      .type("form")
      .send("name=Pwned");

    expect(res.status).to.equal(403);
    expect(res.text).to.equal("Forbidden: cross-site request");
    const accounts = await request(app).get("/api/accounts");
    expect(accounts.text).not.to.include("Pwned");
  });

  it("leaves Host and Origin to the proxy in real server mode (#1629)", async () => {
    process.env.NODE_ENV = "test";
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = sandbox;
    process.env.FIFORE_SESSION_SECRET = "test-secret-does-not-matter-here";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-unused3.sqlite");

    const { app } = reloadServer();
    const res = await request(app).get("/login").set("Host", "fifore.example.org");

    expect(res.status).to.be.oneOf([200, 302]);
    const write = await request(app)
      .post("/api/accounts")
      .set("Host", "fifore.example.org")
      .set("Origin", "https://fifore.example.org");
    expect(write.status).to.equal(401);
  });

  it("serves the household-free /app.css with no session, in real server mode (#1696)", async () => {
    process.env.NODE_ENV = "test";
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = sandbox;
    process.env.FIFORE_SESSION_SECRET = "test-secret-does-not-matter-here";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-unused4.sqlite");

    const { app } = reloadServer();
    const res = await request(app).get("/app.css");

    expect(res.status).to.equal(200);
    expect(res.headers["content-type"]).to.match(/^text\/css/);
  });

  it("still lets /login through with no session, in real server mode", async () => {
    process.env.NODE_ENV = "test";
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = sandbox;
    process.env.FIFORE_SESSION_SECRET = "test-secret-does-not-matter-here";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop-unused2.sqlite");

    const { app } = reloadServer();
    const { status } = await call(app, "/login");

    expect(status).to.equal(200);
  });
});
