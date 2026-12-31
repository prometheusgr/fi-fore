// The month in review, assembled on read from the month's figures (#2631).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { MonthReviewService } = require("../dist/services/MonthReviewService");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { cellMark } = require("../dist/models/MonthTrends");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const DECEMBER = { today: async () => "2026-12-14", currentMonth: async () => "2026-12" };

describe("MonthReviewService on the sample household (#2631)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let trends;
  let review;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-review-sample"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", DECEMBER);
    await services.get("monthTrendsService").setAccountTypes(["cash", "credit", "investment"]);
    trends = await services.get("monthTrendsService").getTrends(12);
    review = await services.get("monthReviewService").reviewOf("2026-11");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const monthOf = (month) => trends.months.find((row) => row.month === month);

  it("is registered in the service container", () => {
    expect(services.get("monthReviewService")).to.be.instanceOf(MonthReviewService);
  });

  it("reads November's money in, spent and saved against plan as Trends does, and October's as the month before", () => {
    expect(review.month).to.equal("2026-11");
    expect(review.actual).to.deep.equal(monthOf("2026-11").actual);
    expect(review.plan).to.deep.equal(monthOf("2026-11").plan);
    expect(review.previous.month).to.equal("2026-10");
    expect(review.previous.flows).to.deep.equal(monthOf("2026-10").actual);
    expect(review.headline.spent).to.equal(monthOf("2026-11").actual.spent);
  });

  it("lists the categories Trends marks over and under plan in November", () => {
    const marked = (mark) =>
      trends.categories
        .filter((row) => {
          const cell = row.months.find((m) => m.month === "2026-11");
          return cellMark(cell.actual, cell.plan) === mark;
        })
        .map((row) => row.category)
        .sort();
    expect(review.over.map((line) => line.category).sort()).to.deep.equal(marked("over"));
    expect(review.under.map((line) => line.category).sort()).to.deep.equal(marked("under"));
    expect(review.overCount).to.equal(review.over.length);
  });

  it("sets each bucket's share against the plan and the rule's lines", () => {
    expect(review.ratio.map((row) => [row.bucket, row.target])).to.deep.equal(trends.lines.map((line) => [line.bucket, line.line]));
    expect(review.ratio[0].actual).to.equal(monthOf("2026-11").split.actual.find((share) => share.bucket === trends.lines[0].bucket).share);
  });

  it("says what November did to the year's saved", async () => {
    const year = await services.get("monthTrendsService").getYearFigures(2026);
    const november = monthOf("2026-11");
    expect(review.yearEffect).to.deep.include({ year: 2026, yearSaved: Math.round(year.total.saved * 100) / 100 });
    expect(review.yearEffect.change).to.be.closeTo(november.actual.saved - november.plan.saved, 0.01);
  });

  it("answers Home's summary with the same figures, without the whole review", async () => {
    const summary = await services.get("monthReviewService").summaryOf("2026-11");
    expect(summary).to.deep.equal({
      month: "2026-11",
      state: review.state,
      toCheckIn: review.toCheckIn,
      actual: review.actual,
      plan: review.plan,
      headline: review.headline,
      overCount: review.overCount,
    });
  });
});

describe("MonthReviewService on a small household (#2631)", function () {
  this.timeout(30000);
  pinTimezone("UTC");
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-review-small"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", DECEMBER);
    await services.get("accountService").createAccount("Review Checking", "cash");
    await services.get("transactionService").importTransactions(
      [
        "date,description,amount,account,category,balance",
        "2026-10-04,Corner shop,-35.00,Review Checking,Groceries,1965.00",
        "2026-11-04,Corner shop,-400.00,Review Checking,Groceries,1600.00",
        "2026-11-12,Gift shop,-120.00,Review Checking,Gifts,1480.00",
        "2026-11-14,Gift shop refund,20.00,Review Checking,Gifts,1500.00",
      ].join("\n"),
    );
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes, target_month) VALUES ('Streaming', -15, 'monthly', 'cash', 'Netflix', '2026-11')",
    );
    const reconciliation = await services.get("reconciliationService").getMonthlyReconciliation("2026-11");
    await services.get("reconciliationService").bulkMarkAsReviewed([], reconciliation.unmatched_transactions.map((t) => t.transaction_id), "2026-11");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const reviewOf = (month) => services.get("monthReviewService").reviewOf(month);

  it("checks November in and lists the plan item it never saw as missed", async () => {
    const review = await reviewOf("2026-11");
    expect(review.state).to.equal("checked-in");
    expect(review.toCheckIn).to.equal(0);
    expect(review.missed).to.deep.equal([{ name: "Netflix", category: "Streaming", due: null, month: "2026-11", amount: 15, income: false }]);
  });

  it("counts the charges no plan item covers, and October's for the comparison", async () => {
    const review = await reviewOf("2026-11");
    expect(review.unplanned).to.deep.equal({ count: 2, amount: 500 });
    expect(review.previous.unplanned).to.deep.equal({ count: 1, amount: 35 });
  });

  it("names no balance gap when the bank reported none", async () => {
    expect((await reviewOf("2026-11")).balanceGaps).to.deep.equal([]);
  });

  it("says the month is back in review, with what is left to check in, once a new charge lands in it", async () => {
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-28,Late sync charge,-9.00,Review Checking,Groceries,1471.00"].join("\n"),
    );
    const review = await reviewOf("2026-11");
    expect(review.state).to.equal("checking-in");
    expect(review.toCheckIn).to.equal(1);
  });
});
