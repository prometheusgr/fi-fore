const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2303: a starter's scenario saves through POST /api/scenarios with its lines, all or nothing, in the request's household.

describe("POST /api/scenarios with lines (#2303)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let app;

  const scenarios = (db) => db.allAsync("SELECT name, start_month, is_active FROM scenarios ORDER BY id");
  const items = (db) =>
    db.allAsync("SELECT category, amount, frequency, target_month, notes, scenario_id FROM forecasts ORDER BY id");

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-starter-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-starter-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api/scenarios", require("../dist/routes/scenarios").default);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      await db.runAsync("DELETE FROM forecasts");
      await db.runAsync("DELETE FROM scenarios");
    }
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  const carScenario = (lines) => ({
    name: "A car",
    start_month: "2027-03",
    is_active: false,
    items: lines,
  });

  it("stores the scenario and every line, linked to it", async () => {
    const res = await request(app)
      .post("/api/scenarios")
      .send(
        carScenario([
          { category: "Automotive", amount: -24000, frequency: "once", target_month: "2027-03", notes: "Purchase or down payment" },
          { category: "Insurance", amount: -140, frequency: "monthly", target_month: "2027-04", notes: "Insurance" },
        ]),
      );

    expect(res.status).to.equal(201);
    expect(await scenarios(householdDb)).to.deep.equal([{ name: "A car", start_month: "2027-03", is_active: 0 }]);
    expect(await items(householdDb)).to.deep.equal([
      { category: "Automotive", amount: -24000, frequency: "once", target_month: "2027-03", notes: "Purchase or down payment", scenario_id: res.body.id },
      { category: "Insurance", amount: -140, frequency: "monthly", target_month: "2027-04", notes: "Insurance", scenario_id: res.body.id },
    ]);
    expect(await scenarios(desktopDb)).to.deep.equal([]);
  });

  it("stores nothing when one line is invalid", async () => {
    const res = await request(app)
      .post("/api/scenarios")
      .send(
        carScenario([
          { category: "Automotive", amount: -24000, frequency: "once", target_month: "2027-03" },
          { category: "Insurance", amount: -140, frequency: "monthly", target_month: "2027-01" },
        ]),
      );

    expect(res.status).to.equal(400);
    expect(res.body.error.message).to.match(/2027-01/);
    expect(await scenarios(householdDb)).to.deep.equal([]);
    expect(await items(householdDb)).to.deep.equal([]);
  });

  it("asks for a category and an amount on every line", async () => {
    const noCategory = await request(app)
      .post("/api/scenarios")
      .send(carScenario([{ category: "", amount: -10, frequency: "monthly", target_month: "2027-03", notes: "Insurance" }]));
    const noAmount = await request(app)
      .post("/api/scenarios")
      .send(carScenario([{ category: "Insurance", amount: "", frequency: "monthly", target_month: "2027-03", notes: "Insurance" }]));

    expect(noCategory.status).to.equal(400);
    expect(noCategory.body.error.message).to.equal("Insurance: choose a category");
    expect(noAmount.status).to.equal(400);
    expect(noAmount.body.error.message).to.equal("Insurance: enter an amount");
    expect(await scenarios(householdDb)).to.deep.equal([]);
  });

  it("rejects a frequency the plan does not know", async () => {
    const res = await request(app)
      .post("/api/scenarios")
      .send(carScenario([{ category: "Insurance", amount: -10, frequency: "weekly", target_month: "2027-03" }]));

    expect(res.status).to.equal(400);
    expect(await scenarios(householdDb)).to.deep.equal([]);
  });

  it("answers 400, not 500, for a line that is not an object", async () => {
    const res = await request(app).post("/api/scenarios").send(carScenario([null]));

    expect(res.status).to.equal(400);
    expect(await scenarios(householdDb)).to.deep.equal([]);
  });

  it("still creates a scenario with no lines, as New scenario does", async () => {
    const res = await request(app).post("/api/scenarios").send({ name: "Hand-built", start_month: "2027-03" });

    expect(res.status).to.equal(201);
    expect(await scenarios(householdDb)).to.have.length(1);
    expect(await items(householdDb)).to.deep.equal([]);
  });
});
