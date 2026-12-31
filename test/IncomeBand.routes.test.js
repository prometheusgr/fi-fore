const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #615: picking an income band on Mix stores the household's band and reloads the same Mix page.

describe("Income band route (#615)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let app;

  const band = async (db) =>
    (await db.allAsync("SELECT preference_value FROM user_preferences WHERE preference_key = 'benchmark_income_band'"))[0]
      ?.preference_value ?? null;

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("income-band-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("income-band-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/month").default);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      await db.runAsync("DELETE FROM user_preferences WHERE preference_key = 'benchmark_income_band'");
    }
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("stores the band in the request's household and reloads that month's Mix", async () => {
    const res = await request(app).post("/api/mix/income-band").type("form").send({ band: "q3", month: "2026-10" });

    expect(res.status).to.equal(200);
    expect(JSON.parse(res.headers["hx-location"])).to.deep.equal({ path: "/api/month/mix?month=2026-10", target: "#main" });
    expect(await band(householdDb)).to.equal("q3");
    expect(await band(desktopDb)).to.equal(null);
  });

  it("clears the band on none", async () => {
    await request(app).post("/api/mix/income-band").type("form").send({ band: "q3", month: "2026-10" });
    await request(app).post("/api/mix/income-band").type("form").send({ band: "none", month: "2026-10" });

    expect(await band(householdDb)).to.equal(null);
  });

  it("refuses a band outside q1 to q5 and stores nothing", async () => {
    const res = await request(app).post("/api/mix/income-band").type("form").send({ band: "75000", month: "2026-10" });

    expect(res.status).to.equal(400);
    expect(await band(householdDb)).to.equal(null);
  });

  it("refuses a year, since Year has no Mix to reload (#2485)", async () => {
    const res = await request(app).post("/api/mix/income-band").type("form").send({ band: "q3", year: "2026" });

    expect(res.status).to.equal(400);
  });

  it("refuses a request with no valid period to return to", async () => {
    const res = await request(app).post("/api/mix/income-band").type("form").send({ band: "q3", month: "//evil.example" });

    expect(res.status).to.equal(400);
    expect(await band(householdDb)).to.equal(null);
  });
});
