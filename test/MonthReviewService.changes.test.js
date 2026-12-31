// A checked-in month's review is kept; when the month comes back and is checked in again, the review says what changed (#2633).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const { roundMoney } = require("../dist/utils/moneyUtils");

const DECEMBER = { today: async () => "2026-12-14", currentMonth: async () => "2026-12", getTimeZone: async () => null };

describe("MonthReviewService: what changed since the last version (#2633)", function () {
  this.timeout(30000);
  pinTimezone("UTC");
  let db;
  let services;
  let insuranceId;

  const reviewOf = () => services.get("monthReviewService").reviewOf("2026-11");
  const storedRow = () => db.allAsync("SELECT * FROM month_review_snapshots WHERE month = '2026-11'").then((rows) => rows[0]);

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-review-changes"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", DECEMBER);
    await services.get("accountService").createAccount("Changes Checking", "cash");
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-04,Corner shop,-400.00,Changes Checking,Groceries,1600.00"].join("\n"),
    );
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes, target_month) VALUES ('Insurance', -118, 'monthly', 'cash', 'Car insurance', '2026-11')",
    );
    insuranceId = (await db.allAsync("SELECT id FROM forecasts WHERE notes = 'Car insurance'"))[0].id;
    const reconciliation = await services.get("reconciliationService").getMonthlyReconciliation("2026-11");
    await services.get("reconciliationService").bulkMarkAsReviewed([], reconciliation.unmatched_transactions.map((t) => t.transaction_id), "2026-11");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("keeps the first checked-in version silently: nothing to compare yet", async () => {
    const review = await reviewOf();
    expect(review.state).to.equal("checked-in");
    expect(review.missed.map((item) => item.name)).to.include("Car insurance");
    expect(review.changes).to.equal(null);
    const row = await storedRow();
    expect(JSON.parse(row.snapshot).missed).to.deep.include({ name: "Car insurance", amount: 118, income: false });
    expect(row.previous).to.equal(null);
    expect((await reviewOf()).changes).to.equal(null);
  });

  it("shows nothing new and keeps the version while the month is back to checking in", async () => {
    const before = await storedRow();
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-20,Car insurance,-118.00,Changes Checking,Insurance,1482.00"].join("\n"),
    );
    const review = await reviewOf();
    expect(review.state).to.equal("checking-in");
    expect(review.changes).to.equal(null);
    expect(await storedRow()).to.deep.equal(before);
  });

  it("says what changed once it is checked in again, since the version before", async () => {
    const before = await storedRow();
    const charge = (await db.allAsync("SELECT id FROM transactions WHERE description = 'Car insurance'"))[0];
    await services.get("reconciliationService").createMatch(insuranceId, charge.id);
    const review = await reviewOf();
    expect(review.state).to.equal("checked-in");
    expect(review.changes.since).to.equal(before.taken_at);
    expect(review.changes.totals).to.deep.include({ total: "spent", change: 118 });
    expect(review.changes.lines).to.deep.include({ list: "missed", name: "Car insurance", amount: 118, income: false, entered: false });
    const row = await storedRow();
    expect(row.previous).to.equal(before.snapshot);
    expect(row.previous_taken_at).to.equal(before.taken_at);
    expect(JSON.parse(row.snapshot).missed).to.deep.equal([]);
  });

  it("keeps saying what changed on later reads, until the review changes again", async () => {
    const row = await storedRow();
    const [first, second] = await Promise.all([reviewOf(), reviewOf()]);
    expect(first.changes).to.deep.equal(second.changes);
    expect(first.changes.lines).to.deep.include({ list: "missed", name: "Car insurance", amount: 118, income: false, entered: false });
    expect(await storedRow()).to.deep.equal(row);
  });

  it("compares a second rewrite with the first, since the day the first was kept", async () => {
    const before = await storedRow();
    await db.runAsync("UPDATE month_review_snapshots SET taken_at = '2026-12-10 09:00:00' WHERE month = '2026-11'");
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-25,Bookshop,-60.00,Changes Checking,Groceries,1422.00"].join("\n"),
    );
    const late = await db.allAsync("SELECT id FROM transactions WHERE description = 'Bookshop'");
    await services.get("reconciliationService").bulkMarkAsReviewed([], late.map((t) => t.id), "2026-11");
    const review = await reviewOf();
    expect(review.changes.since).to.equal("2026-12-10 09:00:00");
    expect(review.changes.totals).to.deep.include({ total: "spent", change: 60 });
    expect(review.changes.lines.map((line) => line.name)).not.to.include("Car insurance");
    expect((await storedRow()).previous).to.equal(before.snapshot);
  });

  it("answers the version that won when two reads rewrite it at once", async () => {
    const repository = services.get("monthReviewSnapshotRepository");
    const kept = await repository.get("2026-11");
    const next = { ...kept.snapshot, spent: kept.snapshot.spent + 5 };
    expect(await repository.replace("2026-11", kept.stored, next)).to.equal(true);
    expect(await repository.replace("2026-11", kept.stored, { ...next, spent: next.spent + 5 })).to.equal(false);
    expect((await repository.get("2026-11")).snapshot).to.deep.equal(next);
  });

  it("rewrites over the version another read kept first, so neither read's version is lost", async () => {
    const real = services.get("monthReviewSnapshotRepository");
    const competing = { ...(await real.get("2026-11")).snapshot, spent: 1 };
    let raced = false;
    const racing = Object.create(real);
    racing.replace = async (month, stored, snapshot) => {
      if (!raced) {
        raced = true;
        await real.replace(month, stored, competing);
      }
      return real.replace(month, stored, snapshot);
    };
    const other = ServiceContainer.forDatabase(db);
    other.override("householdClockService", DECEMBER);
    other.override("monthReviewSnapshotRepository", racing);
    const review = await other.get("monthReviewService").reviewOf("2026-11");
    const row = await storedRow();
    expect(JSON.parse(row.previous)).to.deep.equal(competing);
    expect(review.changes.since).to.equal(row.previous_taken_at);
    expect(review.changes.totals).to.deep.include({ total: "spent", change: roundMoney(JSON.parse(row.snapshot).spent - 1) });
  });

  it("keeps the first version from Home's Last month card too, before the review is opened", async () => {
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-10-04,Corner shop,-35.00,Changes Checking,Groceries,1965.00"].join("\n"),
    );
    const october = await services.get("reconciliationService").getMonthlyReconciliation("2026-10");
    await services.get("reconciliationService").bulkMarkAsReviewed([], october.unmatched_transactions.map((t) => t.transaction_id), "2026-10");
    await services.get("monthReviewService").summaryOf("2026-10");
    const rows = await db.allAsync("SELECT month FROM month_review_snapshots WHERE month = '2026-10'");
    expect(rows).to.have.length(1);
  });
});
