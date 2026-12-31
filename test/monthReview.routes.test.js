// The month in review's page, Home's Last month card, and the links to them from Check-in and Trends (#2631).

const fs = require("fs");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { createHomeRouter } = require("../dist/routes/home");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("Month in review routes (#2631)", function () {
  this.timeout(30000);
  pinTimezone("UTC");
  let db;
  let container;
  let app;

  before(async function () {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-review-routes"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12", getTimeZone: async () => null });
    await container.get("accountService").createAccount("Routes Checking", "cash");
    await container.get("transactionService").importTransactions(
      [
        "date,description,amount,account,category,balance",
        "2026-11-04,Corner shop,-42.50,Routes Checking,Groceries,1457.50",
        "2026-12-03,Corner shop,-12.00,Routes Checking,Groceries,1445.50",
      ].join("\n"),
    );
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes, target_month) VALUES ('Streaming', -15, 'monthly', 'cash', 'Netflix', '2026-11')",
    );
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation("2026-11");
    await container.get("reconciliationService").bulkMarkAsReviewed([], reconciliation.unmatched_transactions.map((t) => t.transaction_id), "2026-11");
    await container.get("userPreferenceService").setPreference("onboarding_completed", "true");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use(require("../dist/routes/days").default);
    app.use("/api", require("../dist/routes/month").default);
    app.use(createHomeRouter());
    app.use(errorHandler);
  });

  after(async function () {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("opens a checked-in month's review with its missed charge", async function () {
    const res = await request(app).get("/api/month/review?month=2026-11").expect(200);
    expect(res.text).to.include("November in review · all checked in");
    expect(res.text).to.match(/data-testid="review-missed".*Netflix/s);
  });

  it("shows the household's note for the month on its review, and not on a month not yet ended (#2632)", async function () {
    await container.get("monthNoteService").save("2026-11", "Roof <b>repair</b>");
    const res = await request(app).get("/api/month/review?month=2026-11").expect(200);
    expect(res.text).to.match(/data-testid="review-note".*Roof &lt;b&gt;repair&lt;\/b&gt;/s);
    const running = await request(app).get("/api/month/review?month=2026-12").expect(200);
    expect(running.text).to.not.include('data-testid="review-note"');
  });

  it("opens last month's review when no month is named", async function () {
    const res = await request(app).get("/api/month/review").expect(200);
    expect(res.text).to.include('data-month="2026-11"');
  });

  it("refuses a month that is not a month", async function () {
    await request(app).get("/api/month/review?month=November").expect(400);
  });

  it("says this month is still running", async function () {
    const res = await request(app).get("/api/month/review?month=2026-12").expect(200);
    expect(res.text).to.include("December is still running.");
  });

  it("links Check-in's strip and Trends' checked-in column to the review", async function () {
    const days = await request(app).get("/days?tab=review").expect(200);
    expect(days.text).to.include('href="/api/month/review?month=2026-11"');
    const trends = await request(app).get("/api/month").expect(200);
    expect(trends.text).to.match(/data-testid="month-review-link"[^>]*>Review ›/);
  });

  it("answers Home's Last month card for November", async function () {
    const res = await request(app).get("/api/home/last-month").expect(200);
    expect(res.text).to.include('data-testid="home-last-month"');
    expect(res.text).to.include("November in review");
    expect(res.text).to.include('href="/api/month/review?month=2026-11"');
  });

  it("puts the Last month slot on Home", async function () {
    const res = await request(app).get("/home").expect(200);
    expect(res.text).to.include('hx-get="/api/home/last-month"');
  });

  it("says the card's review is being updated once a new charge lands in November", async function () {
    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-28,Late charge,-9.00,Routes Checking,Groceries,1436.50"].join("\n"),
    );
    const card = await request(app).get("/api/home/last-month").expect(200);
    expect(card.text).to.include("being updated · 1 new to check in");
    const page = await request(app).get("/api/month/review?month=2026-11").expect(200);
    expect(page.text).to.include("November in review · being updated · 1 new to check in");
  });
});
