const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");

const accountRoutes = require("../dist/routes/accounts").default;
const transactionRoutes = require("../dist/routes/transactions").default;
const {
  createHouseholdContextMiddleware,
} = require("../dist/middleware/householdContext");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * Epic 02's end-to-end guarantee: two households served concurrently by one
 * process, through the real route handlers, never read each other's data.
 *
 * This exercises the whole per-request path at once — the household middleware
 * resolving a DatabaseManager and a ServiceContainer, and converted handlers
 * resolving services off the request — rather than any single unit of it. It is
 * the test that fails if a future change reintroduces a module-level
 * getService() or a singleton DatabaseManager in a route.
 */
describe("two households served concurrently stay isolated", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `two-households-${process.pid}-${Date.now()}`
  );
  const householdsRoot = path.join(sandbox, "households");
  let previousTestDbPath;
  let server;
  let base;

  before(async () => {
    for (const id of ["smith", "jones"]) {
      fs.mkdirSync(path.join(householdsRoot, id), { recursive: true });
    }
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");

    // A server-mode app: the household middleware in front of the real routers.
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      // Stand-in for the auth layer (#107).
      req.auth = { householdId: req.headers["x-household"] };
      next();
    });
    app.use(createHouseholdContextMiddleware());
    // accountRoutes first: transactions.ts also defines GET /accounts.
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
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  /** Issues a request as a given household through the real route stack. */
  async function as(householdId, method, urlPath, payload) {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: {
        "x-household": householdId,
        "Content-Type": "application/json",
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // HTML response; the text assertions below are what matter.
    }
    return { status: res.status, json, text };
  }

  it("keeps accounts created by one household invisible to the other", async () => {
    const created = await as("smith", "POST", "/api/accounts", {
      name: "Smith Joint Checking",
      account_type: "cash",
    });
    expect(created.status).to.be.below(400, created.text);

    const smith = await as("smith", "GET", "/api/accounts");
    const jones = await as("jones", "GET", "/api/accounts");

    expect(smith.text).to.include("Smith Joint Checking");
    expect(jones.text).to.not.include("Smith Joint Checking");
  });

  it("keeps transactions written by one household out of the other's reads", async () => {
    const created = await as("smith", "POST", "/api/transactions", {
      date: "2026-09-01",
      account: "Smith Joint Checking",
      description: "SMITH-ONLY-GROCERIES",
      amount: -42.5,
      category: "Groceries",
    });
    expect(created.status).to.be.below(400, created.text);

    const smith = await as("smith", "GET", "/api/transactions");
    const jones = await as("jones", "GET", "/api/transactions");

    expect(smith.text).to.include("SMITH-ONLY-GROCERIES");
    expect(jones.text).to.not.include("SMITH-ONLY-GROCERIES");
  });

  it("returns the created id from the writing household's own database", async () => {
    // Regression guard for POST /transactions, which inserted through the
    // singleton and read the id back from that same wrong database.
    const created = await as("jones", "POST", "/api/transactions", {
      date: "2026-09-02",
      account: "Jones Checking",
      description: "JONES-ONLY-RENT",
      amount: -1200,
      category: "Housing",
    });
    expect(created.status).to.be.below(400, created.text);

    const id =
      created.json?.data?.transaction?.id ?? created.json?.transaction?.id;
    expect(id, `no id in ${created.text}`).to.be.a("number");

    const readBack = async (household) =>
      ServiceContainer.forDatabase(
        DatabaseManager.getInstanceForHousehold(household)
      )
        .get("transactionRepository")
        .getById(id);

    const inJones = await readBack("jones");
    expect(inJones, "id not found in the writing household").to.exist;
    expect(inJones.description).to.equal("JONES-ONLY-RENT");

    const inSmith = await readBack("smith");
    expect(
      inSmith?.description === "JONES-ONLY-RENT",
      "the writing household's row is visible to the other household"
    ).to.equal(false);
  });

  it("stays isolated under interleaved concurrent requests", async () => {
    // Both households write concurrently, so a shared container or connection
    // surfaces as cross-contamination rather than passing as a clean
    // sequential run.
    const writes = [];
    for (let i = 0; i < 6; i++) {
      writes.push(
        as("smith", "POST", "/api/transactions", {
          date: "2026-09-10",
          account: "Smith Joint Checking",
          description: `SMITH-CONCURRENT-${i}`,
          amount: -10 - i,
          category: "Groceries",
        }),
        as("jones", "POST", "/api/transactions", {
          date: "2026-09-10",
          account: "Jones Checking",
          description: `JONES-CONCURRENT-${i}`,
          amount: -20 - i,
          category: "Groceries",
        })
      );
    }
    const results = await Promise.all(writes);
    for (const r of results) {
      expect(r.status).to.be.below(400, r.text);
    }

    const [smith, jones] = await Promise.all([
      as("smith", "GET", "/api/transactions"),
      as("jones", "GET", "/api/transactions"),
    ]);

    for (let i = 0; i < 6; i++) {
      expect(smith.text).to.include(`SMITH-CONCURRENT-${i}`);
      expect(smith.text).to.not.include(`JONES-CONCURRENT-${i}`);
      expect(jones.text).to.include(`JONES-CONCURRENT-${i}`);
      expect(jones.text).to.not.include(`SMITH-CONCURRENT-${i}`);
    }
  });

  it("serves each household from its own database file", () => {
    const smithDb = DatabaseManager.getInstanceForHousehold("smith");
    const jonesDb = DatabaseManager.getInstanceForHousehold("jones");

    expect(smithDb).to.not.equal(jonesDb);
    expect(smithDb.getDatabasePath()).to.not.equal(jonesDb.getDatabasePath());
    expect(smithDb.getDatabasePath()).to.include(
      path.join("households", "smith")
    );
    expect(smithDb).to.not.equal(DatabaseManager.getInstance());
  });
});
