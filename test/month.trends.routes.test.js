// Month trends as data (#2430), and the Month page over the household's range (#2432).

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

describe("Month trends routes (#2430)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let app;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-trends-routes"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    const container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/month").default);
    app.use(errorHandler);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("opens Trends on a year's months with ?year, and each month heads a link to Check-in", async () => {
    const res = await request(app).get("/api/month?year=2027").expect(200);
    expect(res.text).to.include('href="/days?month=2027-01"');
    expect(res.text).to.include('href="/days?month=2027-12"');
    expect(res.text).to.not.include('href="/days?month=2026-12"');
  });

  it("ignores a year that is not a year", async () => {
    const res = await request(app).get("/api/month?year=abc").expect(200);
    expect(res.text).to.include('href="/days?month=2026-12"');
  });

  it("answers the trends over the household's range", async () => {
    const res = await request(app).get("/api/month/trends").expect(200);
    expect(res.body.data.range).to.equal(12);
    expect(res.body.data.months).to.have.length(12);
    expect(res.body.data.readings[0].kind).to.equal("spending");
  });

  it("opens Month on the trends over the household's range", async () => {
    const res = await request(app).get("/api/month").expect(200);
    expect(res.text).to.include('data-controller="month-trends"');
    expect(res.text).to.include('data-testid="month-ratio-trend"');
    expect(res.text).to.include('data-testid="month-side-by-side"');
    expect(res.text).to.include('data-testid="month-overview-chart"');
    expect(res.text).to.match(/aria-pressed="true"[^>]*>12 months</);
  });

  it("opens on the overview chart, then the ratio by month, then the months side by side (#2517)", async () => {
    const { text } = await request(app).get("/api/month").expect(200);
    const at = (id) => text.indexOf(`data-testid="${id}"`);
    expect(at("month-overview-chart")).to.be.above(-1);
    expect(at("month-overview-chart")).to.be.below(at("month-ratio-trend"));
    expect(at("month-ratio-trend")).to.be.below(at("month-side-by-side"));
  });

  it("saves a range the page picks and answers the page over it", async () => {
    const res = await request(app).put("/api/month/range").type("form").send({ range: "6" }).expect(200);
    expect(res.text).to.match(/aria-pressed="true"[^>]*>6 months</);
    expect(res.text.match(/data-testid="month-ratio-row"/g)).to.have.length(6);
    const data = await request(app).get("/api/month/trends").expect(200);
    expect(data.body.data.months).to.have.length(6);
    await request(app).put("/api/month/range").type("form").send({ range: "12" }).expect(200);
  });

  it("refuses a range other than 6, 12 or 24 months", async () => {
    const res = await request(app).put("/api/month/range").type("form").send({ range: "7" }).expect(400);
    expect(res.text).to.include("6, 12 or 24");
  });

  it("moves a drifting category's plan line and answers the refreshed body with what changed", async () => {
    const res = await request(app).post("/api/month/plan-line").set("HX-Request", "true").type("form").send({ category: "Groceries" }).expect(200);
    expect(res.text).to.include('id="month-trends-body"');
    expect(res.text).to.match(/Groceries now planned at \$70\d a month\./);
    expect(res.text).to.include('href="/api/forecasts?category=Groceries"');
    const groceries = res.text.slice(res.text.indexOf('data-category="Groceries"'));
    expect(groceries.slice(0, groceries.indexOf("</tr>"))).to.not.include("hx-post");
  });

  it("hands the status line what Undo needs, and Undo answers the refreshed body without it (#2493)", async () => {
    const done = await request(app).post("/api/month/plan-line").set("HX-Request", "true").type("form").send({ category: "Clothing/Shoes" }).expect(200);
    const itemId = done.text.match(/data-undo-item="(\d+)"/)[1];
    expect(done.text).to.not.include("data-undo-amount");
    const undone = await request(app).post("/api/month/plan-line/undo").set("HX-Request", "true").type("form").send({ itemId }).expect(200);
    expect(undone.text).to.include('id="month-trends-body"');
    expect(undone.text).to.not.include('data-testid="month-status"');
    await request(app).post("/api/month/plan-line/undo").set("HX-Request", "true").type("form").send({ itemId }).expect(400);
  });

  it("refuses a plan change for a category on its plan line", async () => {
    const res = await request(app).post("/api/month/plan-line").set("HX-Request", "true").type("form").send({ category: "Gasoline/Fuel" }).expect(400);
    expect(res.text).to.include("nothing to change");
  });

  it("exports the trends as a Markdown file", async () => {
    const res = await request(app).get("/api/month/export.md").expect(200);
    expect(res.headers["content-type"]).to.match(/text\/markdown/);
    expect(res.headers["content-disposition"]).to.include('attachment; filename="month-trends-2026-12.md"');
    expect(res.text).to.match(/^# Trends, December 2026 \(12 months\)/);
  });

  describe("account type filter (#2698)", () => {
    it("defaults to Cash and Credit checked, Investment unchecked", async () => {
      const res = await request(app).get("/api/month").expect(200);
      expect(res.text).to.match(/value="cash"[^>]*checked/);
      expect(res.text).to.match(/value="credit"[^>]*checked/);
      expect(res.text).to.not.match(/value="investment"[^>]*checked/);
    });

    it("saves the household's account type pick and answers the page over it", async () => {
      const res = await request(app).put("/api/month/account-types").type("form").send("accountTypes=cash&accountTypes=credit&accountTypes=investment").expect(200);
      expect(res.text).to.match(/value="investment"[^>]*checked/);
      const page = await request(app).get("/api/month").expect(200);
      expect(page.text).to.match(/value="investment"[^>]*checked/);
      await request(app).put("/api/month/account-types").type("form").send("accountTypes=cash&accountTypes=credit").expect(200);
    });

    it("sends the year with the pick on a year of Trends, and none on the range", async () => {
      const year = await request(app).get("/api/month?year=2027").expect(200);
      expect(year.text).to.match(/data-testid="month-account-types"[^>]*hx-vals="[^"]*2027/);
      const range = await request(app).get("/api/month").expect(200);
      expect(range.text).to.not.match(/data-testid="month-account-types"[^>]*hx-vals/);
    });

    it("keeps the year Trends was showing when the pick changes", async () => {
      const res = await request(app).put("/api/month/account-types").type("form").send("year=2027&accountTypes=cash&accountTypes=credit&accountTypes=investment").expect(200);
      expect(res.text).to.include('href="/days?month=2027-12"');
      expect(res.text).to.not.include('href="/days?month=2026-12"');
      await request(app).put("/api/month/account-types").type("form").send("accountTypes=cash&accountTypes=credit").expect(200);
    });

    it("refuses when no account types are checked", async () => {
      const res = await request(app).put("/api/month/account-types").type("form").send("accountTypes=").expect(400);
      expect(res.text).to.include("at least one account type");
    });
  });
});
