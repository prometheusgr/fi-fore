// Plan items, decisions first (#2462): the page over the sample household, its month, Group kept per user, Delete with Undo, history in place.

const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("Plan items page routes (#2462)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let app;
  let container;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("plan-items-routes"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/forecast").default);
    app.use("/api", require("../dist/routes/recurringProposals").default);
    app.use(errorHandler);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const page = async (query = "") => (await request(app).get(`/api/forecasts${query}`).expect(200)).text;

  it("opens on the household's month with the answer card's figures", async () => {
    const html = await page();
    expect(html).to.include('data-testid="plan-period-label">December 2026<');
    expect(html).to.match(/data-testid="plan-answer-decisions"[^>]*>\d+ plan lines? needs? a decision/);
    expect(html).to.include("$5,700");
    expect(html).to.include("$4,388");
    expect(html).to.include("$3,580 a year");
    expect(html).to.include('data-surface="plan"');
  });

  it("deep links a month, and keeps Applies in's old links on it", async () => {
    expect(await page("?month=2026-11")).to.include('data-testid="plan-period-label">November 2026<');
    expect(await page("?applies=2026-10")).to.include('data-testid="plan-period-label">October 2026<');
  });

  it("keeps the Group a user picks for their next visit", async () => {
    await page("?group=bucket");
    expect(await page()).to.match(/data-group="bucket"[^>]*aria-pressed="true"/);
    await page("?group=state");
    expect(await page()).to.match(/data-group="state"[^>]*aria-pressed="true"/);
  });

  it("counts each Show chip as the rows it keeps", async () => {
    const html = await page("?show=not-due");
    const count = Number(/data-show="not-due"[^>]*>[^<]*<span class="segment-count">(\d+)</.exec(html)[1]);
    expect(count).to.be.greaterThan(0);
    expect((html.match(/data-testid="txn-row"/g) || []).length).to.equal(count);
  });

  it("deletes a plan item and puts it back on Undo", async () => {
    const [{ id }] = await db.allAsync("SELECT id FROM forecasts WHERE category = 'Media'");
    await request(app).delete(`/api/forecast/items/${id}`).expect(200);
    expect(await db.allAsync("SELECT id FROM forecasts WHERE id = ?", [id])).to.have.length(0);
    await request(app).post(`/api/forecast/items/${id}/restore`).expect(200);
    expect(await db.allAsync("SELECT id FROM forecasts WHERE id = ?", [id])).to.have.length(1);
  });

  it("puts back the loan and savings goal that pointed at a deleted plan item", async () => {
    const [{ id }] = await db.allAsync("SELECT id FROM forecasts WHERE category = 'Telephone'");
    const [{ id: accountId }] = await db.allAsync("SELECT id FROM accounts ORDER BY id LIMIT 1");
    await db.runAsync("INSERT INTO loans (account_id, payment_forecast_id) VALUES (?, ?)", [accountId, id]);
    await db.runAsync("INSERT INTO savings_goals (name, amount, target_month, forecast_id) VALUES ('Trip', 1200, '2027-12', ?)", [id]);
    await request(app).delete(`/api/forecast/items/${id}`).expect(200);
    await request(app).post(`/api/forecast/items/${id}/restore`).expect(200);
    expect(await db.allAsync("SELECT payment_forecast_id AS f FROM loans WHERE account_id = ?", [accountId])).to.deep.equal([{ f: id }]);
    expect(await db.allAsync("SELECT forecast_id AS f FROM savings_goals WHERE name = 'Trip'")).to.deep.equal([{ f: id }]);
  });

  it("still lists the plan when month trends, history or the 50/30/20 lines fail to read", async () => {
    const { PlanItemsPageService } = require("../dist/services/PlanItemsPageService");
    const get = (key) => container.get(key);
    const fail = () => Promise.reject(new Error("unreadable"));
    const service = new PlanItemsPageService({
      forecastService: get("forecastService"),
      reconciliationService: get("reconciliationService"),
      monthTrendsService: { getTrends: fail },
      recurringProposalService: { proposals: fail },
      budgetRuleService: { getPlanBucketing: fail },
      categoryService: get("categoryService"),
      scenarioService: get("scenarioService"),
      userPreferenceService: get("userPreferenceService"),
      removedForecastRepository: get("removedForecastRepository"),
      householdClock: get("householdClockService"),
    });
    const data = await service.getPage({ includeWhatIf: false, filters: {} });
    expect(data.lines.length).to.be.greaterThan(10);
    expect(data.history).to.deep.equal([]);
    expect(data.answer.offPlan).to.equal(0);
  });

  it("reads Match suggested, with Accept, for a line delayed into the month (#2503)", async () => {
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, target_month, forecast_type, account_type, notes) VALUES ('Utilities', -77.5, 'quarterly', '2026-10', 'transaction', 'cash', 'Zephyr Gas')",
    );
    const [{ id: lastID }] = await db.allAsync("SELECT id FROM forecasts WHERE notes = 'Zephyr Gas'");
    await container.get("forecastService").delayForecast(lastID, "2026-10", "2026-11");
    const [{ id: accountId }] = await db.allAsync("SELECT id FROM accounts ORDER BY id LIMIT 1");
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category, reviewed) VALUES ('2026-11-09', ?, 'ZEPHYR GAS', -77.5, 'Utilities', 0)",
      [accountId],
    );
    const html = await page("?month=2026-11&show=suggested");
    expect(html).to.include("Match suggested: ZEPHYR GAS");
    expect(html).to.not.include("not seen yet");
    expect(html).to.include('data-occurrence-month="2026-10"');
  });

  it("sends the old Recurring page to From your history", async () => {
    const res = await request(app).get("/api/forecasts/recurring").expect(303);
    expect(res.headers.location).to.equal("/api/forecasts?show=history");
  });

  it("lands Add and Dismiss back on the page they came from, with what to undo", async () => {
    const html = await page("?show=history");
    const keys = [...new Set([...html.matchAll(/hx-vals="([^"]+)"/g)].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')).keys))];
    expect(keys.length).to.be.greaterThan(1);
    const back = "/api/forecasts?show=history";
    const dismissed = await request(app).post("/api/forecasts/recurring/dismiss").type("form").send({ keys: keys[0], return: back }).expect(303);
    expect(dismissed.headers.location).to.match(/^\/api\/forecasts\?show=history&dismissed=/);
    const added = await request(app).post("/api/forecasts/recurring/accept").type("form").send({ keys: keys[1], return: back }).expect(303);
    expect(added.headers.location).to.match(/^\/api\/forecasts\?show=history&added=\d+$/);
  });

  it("refuses to send Add anywhere but the plan items page", async () => {
    const html = await page("?show=history");
    const key = JSON.parse(/hx-vals="([^"]+)"/.exec(html)[1].replace(/&quot;/g, '"')).keys;
    await request(app).post("/api/forecasts/recurring/dismiss").type("form").send({ keys: key, return: "https://example.com/" }).expect(400);
  });
});
