// Month's trends page replaces the Overview, the Charges, Mix and Cash lenses, Month in Review, Monthly Dashboard and Monthly Summary (#2432).
const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { NAVIGATION_ITEMS } = require("../dist/views/NavigationView");
const { renderMonthMixView } = require("../dist/views/MonthMixView");

describe("Month's old pages land on the trends page or the piece's new home (#2432)", function () {
  this.timeout(30000);
  let db;
  let app;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-cut-lenses"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    app = express();
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/transactions").default);
    app.use("/api", require("../dist/routes/forecast").default);
    app.use(require("../dist/routes/reconciliationPages").default);
    app.use(require("../dist/routes/days").default);
    app.use(errorHandler);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  for (const old of ["/api/dashboard", "/api/monthly-dashboard?month=2026-03", "/api/monthly-summary", "/api/forecast/projection?startMonth=2026-03", "/api/reconciliation/2026-03/summary", "/months?month=2026-03"]) {
    it(`sends ${old} to Month`, async () => {
      const res = await request(app).get(old).expect(302);
      expect(res.headers.location).to.equal("/api/month");
    });
  }

  it("sends Charges to Plan items on its month, keeping the filters and the assign amount (#2462)", async () => {
    const res = await request(app).get("/api/forecast?month=2026-03&category=Groceries&accountType=cash&assign=120&expandAll=true").expect(302);
    expect(res.headers.location).to.equal("/api/forecasts?month=2026-03&category=Groceries&accountType=cash&assign=120");
    const bare = await request(app).get("/api/forecast").expect(302);
    expect(bare.headers.location).to.equal("/api/forecasts");
  });

  it("opens the add form for the Mix's unassigned amount on the plan items page", async () => {
    const res = await request(app).get("/api/forecasts?applies=2026-03&assign=120").expect(200);
    expect(res.text).to.match(/id="forecastContent"[^>]*data-month="2026-03" data-assign-amount="120"/);
  });

  it("links Month in the navigation to the trends page", () => {
    expect(NAVIGATION_ITEMS.find((item) => item.id === "month").url).to.equal("/api/month");
  });

  it("keeps How it adds up without lens tabs or Room to spend, linking back to Month", () => {
    const mix = { month: "2026-03", ruleActive: true, actual: null, plan: null, forecast: null, assumed: null, room: [], roomFromPlan: false, planDrivers: [] };
    const html = renderMonthMixView(mix);
    expect(html).not.to.include('class="lens-tabs"');
    expect(html).not.to.include('data-testid="mix-room"');
    expect(html).to.include('hx-get="/api/month"');
  });

  it("leaves no link to an old Month page in the views or controllers", () => {
    const OLD = /["'`](\/api\/dashboard|\/api\/monthly-dashboard|\/api\/monthly-summary|\/api\/forecast\/projection|\/api\/forecast\?|\/api\/forecast["'`])|\/summary\$\{|\/reconciliation\/\$\{[^}]+\}\/summary/;
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|js)$/.test(entry.name)) files.push(full);
      }
    };
    walk(path.join(__dirname, "../src/views"));
    for (const name of fs.readdirSync(path.join(__dirname, "../public"))) if (name.endsWith(".js")) files.push(path.join(__dirname, "../public", name));
    const offenders = files.filter((file) => OLD.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(path.join(__dirname, ".."), file));
    expect(offenders).to.deep.equal([]);
  });
});
