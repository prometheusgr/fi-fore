const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const forecastRoutes = require("../dist/routes/forecast").default;
const { parseForecastBody } = require("../dist/routes/forecast");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Forecast item POST and PUT parse the body alike (#1718)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;
  let scenarioId;
  let existingId;

  before(async () => {
    dbPath = getTestDatabasePath("forecast-body-parse");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    scenarioId = (await container.get("scenarioService").createScenario("Move", undefined, true, "2026-01")).id;
    existingId = (
      await container.get("forecastService").createForecastItem({ category: "Rent", amount: -900, frequency: "monthly" })
    ).id;

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", forecastRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  const body = (scenario_id) => ({ category: "Rent", amount: "-900", frequency: "monthly", scenario_id });
  const post = (scenario_id) => request(app).post("/api/forecast/items").send(body(scenario_id));
  const put = (scenario_id) => request(app).put(`/api/forecast/items/${existingId}`).send(body(scenario_id));

  for (const [label, value] of [["blank", ""], ["null", null], ["missing", undefined]]) {
    it(`a ${label} scenario_id means no scenario on both`, async () => {
      const [created, updated] = [await post(value), await put(value)];
      expect(created.status).to.equal(201);
      expect(updated.status).to.equal(200);
      expect(created.body.data.item.scenario_id ?? null).to.equal(null);
      expect(updated.body.data.item.scenario_id ?? null).to.equal(null);
    });
  }

  it("a scenario id links the scenario on both", async () => {
    const [created, updated] = [await post(String(scenarioId)), await put(String(scenarioId))];
    expect(created.body.data.item.scenario_id).to.equal(scenarioId);
    expect(updated.body.data.item.scenario_id).to.equal(scenarioId);
  });

  for (const value of [0, "abc"]) {
    it(`scenario_id ${JSON.stringify(value)} is rejected on both`, async () => {
      const [created, updated] = [await post(value), await put(value)];
      expect(created.status).to.equal(400);
      expect(updated.status).to.equal(400);
      expect(created.body.error.message).to.equal("Invalid scenario_id");
      expect(updated.body.error.message).to.equal(created.body.error.message);
    });
  }

  it("parseForecastBody turns the form's text into a forecast input", () => {
    const input = parseForecastBody({
      body: { category: "Gym", amount: "-50.5", frequency: "monthly", notes: "", title: "Gym membership", target_month: "", end_month: "2026-12", interval_months: "2" },
    });
    expect(input).to.deep.equal({
      category: "Gym",
      amount: -50.5,
      frequency: "monthly",
      notes: "",
      title: "Gym membership",
      target_month: undefined,
      scenario_id: undefined,
      forecast_type: undefined,
      account_type: undefined,
      end_month: "2026-12",
      interval_months: 2,
      card_account_id: undefined,
    });
  });

  it("parseForecastBody reads the card a payment goes to: missing keeps it, blank clears it (#1908)", () => {
    const parse = (card_account_id) => parseForecastBody({ body: { category: "Bills", amount: "-300", frequency: "once", card_account_id } }).card_account_id;
    expect(parse(undefined)).to.equal(undefined);
    expect(parse("")).to.equal(null);
    expect(parse("7")).to.equal(7);
    expect(() => parse("abc")).to.throw("Invalid card_account_id");
  });

  it("parseForecastBody names the missing fields and a bad amount", () => {
    expect(() => parseForecastBody({ body: { category: "Gym", frequency: "monthly" } })).to.throw(
      "Category, amount, and frequency are required",
    );
    expect(() => parseForecastBody({ body: { category: "Gym", amount: "lots", frequency: "monthly" } })).to.throw(
      "Amount must be a valid number",
    );
  });
});
