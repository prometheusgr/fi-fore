const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");

const accountRoutes = require("../dist/routes/accounts").default;
const { createHouseholdContextMiddleware } = require("../dist/middleware/householdContext");
const { createSampleHouseholdMiddleware } = require("../dist/middleware/sampleHouseholdContext");
const { createSampleHouseholdRouter } = require("../dist/routes/sampleHousehold");
const { SampleHouseholdSwitch } = require("../dist/services/SampleHouseholdSwitch");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const SAMPLE_ACCOUNT = "Everyday Checking";

describe("sample household switch (server mode, per household)", () => {
  const sandbox = path.join(process.cwd(), "test", "data", `sample-switch-${process.pid}-${Date.now()}`);
  const householdsRoot = path.join(sandbox, "households");
  let previousTestDbPath;
  let server;
  let base;
  let today;

  before(async () => {
    for (const id of ["smith", "jones"]) {
      fs.mkdirSync(path.join(householdsRoot, id), { recursive: true });
    }
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");

    today = new Date(2026, 10, 20, 9);
    const samples = new SampleHouseholdSwitch(() => today);
    const ownContext = createHouseholdContextMiddleware();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = { householdId: req.headers["x-household"] };
      next();
    });
    app.use("/api/sample", ownContext, createSampleHouseholdRouter(samples));
    app.use("/api", ownContext, createSampleHouseholdMiddleware(samples));
    app.use("/api", accountRoutes);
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

  async function as(householdId, method, urlPath, payload) {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      redirect: "manual",
      headers: { "x-household": householdId, "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    return { status: res.status, location: res.headers.get("location"), text: await res.text() };
  }

  it("opens the sample for one household only, in its own file", async () => {
    const opened = await as("smith", "POST", "/api/sample/open");
    expect(opened.status).to.equal(303);
    expect(opened.location).to.equal("/days?tab=ratio");

    expect((await as("smith", "GET", "/api/accounts")).text).to.include(SAMPLE_ACCOUNT);
    expect((await as("jones", "GET", "/api/accounts")).text).to.not.include(SAMPLE_ACCOUNT);
    expect(fs.existsSync(path.join(householdsRoot, "smith", "transactions.sample.sqlite"))).to.equal(true);
  });

  it("goes back to the real database, which never shows a sample row", async () => {
    await as("smith", "POST", "/api/sample/open");
    const closed = await as("smith", "POST", "/api/sample/close");
    expect(closed.status).to.equal(303);
    const samplePath = path.join(householdsRoot, "smith", "transactions.sample.sqlite");
    expect(DatabaseManager.getOpenSamplePaths().map((p) => p.toLowerCase())).to.not.include(samplePath.toLowerCase());

    expect((await as("smith", "GET", "/api/accounts")).text).to.not.include(SAMPLE_ACCOUNT);
    const real = DatabaseManager.getInstanceForHousehold("smith");
    const rows = await real.allAsync("SELECT COUNT(*) AS n FROM transactions");
    expect(Number(rows[0].n)).to.equal(0);
  });

  it("reset restores the sample after edits", async () => {
    await as("jones", "POST", "/api/sample/open");
    const sample = DatabaseManager.getSampleInstanceFor(DatabaseManager.getInstanceForHousehold("jones"));
    const before = await sample.allAsync("SELECT COUNT(*) AS n FROM transactions");
    await sample.runAsync("DELETE FROM transactions");

    const reset = await as("jones", "POST", "/api/sample/reset");
    expect(reset.status).to.equal(303);

    const fresh = DatabaseManager.getSampleInstanceFor(DatabaseManager.getInstanceForHousehold("jones"));
    const after = await fresh.allAsync("SELECT COUNT(*) AS n FROM transactions");
    expect(Number(after[0].n)).to.equal(Number(before[0].n)).and.to.be.greaterThan(0);
  });

  it("rebuilds the sample on open when it was seeded on an earlier day", async () => {
    await as("smith", "POST", "/api/sample/open");
    const real = DatabaseManager.getInstanceForHousehold("smith");
    await DatabaseManager.getSampleInstanceFor(real).runAsync("DELETE FROM transactions WHERE date > '2026-11-01'");
    await as("smith", "POST", "/api/sample/close");

    today = new Date(2026, 11, 3, 9);
    await as("smith", "POST", "/api/sample/open");
    const rows = await DatabaseManager.getSampleInstanceFor(real).allAsync("SELECT MAX(date) AS d FROM transactions");
    expect(rows[0].d).to.equal("2026-12-03");
  });
});
