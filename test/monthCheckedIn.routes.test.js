// Check-in, Trends and Outlook read a month's state on the household's month (#2630).

const { expect } = require("chai");
const sinon = require("sinon");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const { errorHandler } = require("../dist/middleware/errorHandler");

// A UTC server on Dec 1, 03:00; the household in Los Angeles is still on Nov 30, so November is still running for it.
const LA_EVENING_NOV_30 = new Date("2026-12-01T03:00:00Z");
const MID_DECEMBER = new Date("2026-12-10T12:00:00Z");

describe("A checked-in month on Check-in, Trends and Outlook (#2630)", function () {
  this.timeout(30000);
  pinTimezone("UTC");

  let dbManager;
  let container;
  let clock;
  let app;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("month-checked-in-routes"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    await container.get("accountService").createAccount("Routes Checking", "cash");
    await container.get("transactionService").importTransactions(
      [
        "date,description,amount,account,category,balance",
        "2026-11-04,Corner shop,-42.50,Routes Checking,Groceries,1457.50",
        "2026-12-03,Corner shop,-12.00,Routes Checking,Groceries,1445.50",
      ].join("\n"),
    );
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes) VALUES ('Streaming', -15, 'monthly', 'cash', 'Netflix')",
    );
    for (const month of ["2026-11"]) {
      const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(month);
      await container.get("reconciliationService").bulkMarkAsReviewed(
        reconciliation.unmatched_forecasts.map((f) => ({ forecastId: f.forecast_id, occurrenceMonth: f.occurrence_month ?? month })),
        reconciliation.unmatched_transactions.map((t) => t.transaction_id),
        month,
      );
    }
    await container.get("userPreferenceService").setPreference("onboarding_completed", "true");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use(require("../dist/routes/days").default);
    app.use("/api", require("../dist/routes/month").default);
    app.use(require("../dist/routes/years").default);
    app.use(require("../dist/routes/reconciliationPages").default);
    app.use(errorHandler);
  });

  afterEach(function () {
    clock?.restore();
    clock = undefined;
  });

  after(async function () {
    await dbManager.close();
  });

  function at(now) {
    clock = sinon.useFakeTimers({ now, toFake: ["Date"], shouldClearNativeTimers: true });
  }

  it("Check-in says November is all checked in and lists December's unseen plan items as still coming", async function () {
    at(MID_DECEMBER);
    const res = await request(app).get("/days?tab=review");
    expect(res.text).to.include('data-testid="checked-in-strip"');
    expect(res.text).to.include("November is all checked in.");
    expect(res.text).to.include(">Still coming</h3>");
  });

  it("Check-in shows no strip on a month other than this one", async function () {
    at(MID_DECEMBER);
    const res = await request(app).get("/days?month=2026-11&tab=review");
    expect(res.text).not.to.include('data-testid="checked-in-strip"');
  });

  it("Needs review's re-render keeps Still coming in this month", async function () {
    at(MID_DECEMBER);
    const res = await request(app).get("/api/needs-review/2026-12");
    expect(res.text).to.include(">Still coming</h3>");
    const ended = await request(app).get("/api/needs-review/2026-10");
    expect(ended.text).not.to.include(">Still coming</h3>");
  });

  it("Needs review lists an ended month's unseen plan items as Missed and leaves them out of the pill (#2677)", async function () {
    at(MID_DECEMBER);
    const ended = await request(app).get("/api/needs-review/2026-10");
    expect(ended.text).to.include(">Missed</h3>");
    expect(ended.text).not.to.include("Plan items not seen yet");
    const running = await request(app).get("/api/needs-review/2026-12");
    expect(running.text).not.to.include(">Missed</h3>");
    const days = await request(app).get("/days?month=2026-10&tab=review");
    expect(days.text).to.include(">Missed</h3>");
    expect(days.text).not.to.include('data-testid="days-tab-review-count"');
  });

  it("Trends ticks November and Outlook counts it", async function () {
    at(MID_DECEMBER);
    const trends = await request(app).get("/api/month");
    expect(trends.text).to.match(/data-month="2026-11"><a [^>]*><span class="month-col-name"><span class="checked-in-mark" aria-hidden="true">/);
    const outlook = await request(app).get("/years");
    expect(outlook.text).to.match(/data-testid="year-check-in">1 checked in · December in progress</);
  });

  it("does not check November in while it is still November for the household", async function () {
    at(LA_EVENING_NOV_30);
    await container.get("householdClockService").setTimeZone("America/Los_Angeles");
    try {
      const trends = await request(app).get("/api/month");
      expect(trends.text).to.include('data-month="2026-11"');
      expect(trends.text).not.to.match(/data-month="2026-11"><a [^>]*><span class="month-col-name"><span class="checked-in-mark" aria-hidden="true">/);
      const outlook = await request(app).get("/years");
      expect(outlook.text).to.include("November in progress");
    } finally {
      await container.get("householdClockService").setTimeZone("");
    }
  });

  it("sends November back to review when a new charge is dated in it", async function () {
    at(MID_DECEMBER);
    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-28,Late charge,-9.00,Routes Checking,Groceries,1436.50"].join("\n"),
    );
    const days = await request(app).get("/days?tab=review");
    expect(days.text).not.to.include('data-testid="checked-in-strip"');
    const trends = await request(app).get("/api/month");
    expect(trends.text).not.to.match(/data-month="2026-11"><a [^>]*><span class="month-col-name"><span class="checked-in-mark" aria-hidden="true">/);
  });
});
