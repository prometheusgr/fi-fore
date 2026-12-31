const { expect } = require("chai");
const sinon = require("sinon");
const { monthState } = require("../dist/models/MonthState");
const { MonthStateService } = require("../dist/services/MonthStateService");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const THIS_MONTH = "2026-12";

function fakeService({ counts = {}, transactionMonths = Object.keys(counts), thisMonth = THIS_MONTH } = {}) {
  const asked = [];
  const service = new MonthStateService({
    householdClock: { currentMonth: async () => thisMonth },
    transactionMonths: async () => transactionMonths,
    countToCheckIn: async (month) => {
      asked.push(month);
      return counts[month] ?? 0;
    },
  });
  return { service, asked };
}

describe("monthState (#2630)", function () {
  it("calls an ended month with nothing to review checked in", function () {
    expect(monthState("2026-11", THIS_MONTH, { hasTransactions: true, reviewCount: 0 })).to.equal("checked-in");
  });

  it("calls an ended month with something to review checking in", function () {
    expect(monthState("2026-11", THIS_MONTH, { hasTransactions: true, reviewCount: 2 })).to.equal("checking-in");
  });

  it("never checks in the month still running, even with nothing to review", function () {
    expect(monthState(THIS_MONTH, THIS_MONTH, { hasTransactions: true, reviewCount: 0 })).to.equal("running");
  });

  it("calls a later month ahead", function () {
    expect(monthState("2027-01", THIS_MONTH, { hasTransactions: false, reviewCount: 0 })).to.equal("ahead");
  });

  it("calls an ended month with no transactions empty, not checked in", function () {
    expect(monthState("2026-03", THIS_MONTH, { hasTransactions: false, reviewCount: 0 })).to.equal("empty");
  });
});

describe("MonthStateService (#2630)", function () {
  it("reads a month's state from the household's month and its review count", async function () {
    const { service } = fakeService({ counts: { "2026-10": 3, "2026-11": 0 } });
    expect(await service.stateOf("2026-11")).to.equal("checked-in");
    expect(await service.stateOf("2026-10")).to.equal("checking-in");
    expect(await service.stateOf(THIS_MONTH)).to.equal("running");
  });

  it("counts review only for ended months that hold transactions", async function () {
    const { service, asked } = fakeService({ counts: { "2026-11": 0, [THIS_MONTH]: 4 }, transactionMonths: ["2026-11", THIS_MONTH] });
    const states = await service.statesOf(["2026-09", "2026-11", THIS_MONTH, "2027-01"]);
    expect(Object.fromEntries(states)).to.deep.equal({ "2026-09": "empty", "2026-11": "checked-in", [THIS_MONTH]: "running", "2027-01": "ahead" });
    expect(asked).to.deep.equal(["2026-11"]);
  });

  it("answers a month's state with what is left to check in, counting it once (#2631)", async function () {
    const { service, asked } = fakeService({ counts: { "2026-10": 3, "2026-11": 0 } });
    expect(await service.checkInOf("2026-10")).to.deep.equal({ state: "checking-in", toCheckIn: 3 });
    expect(await service.checkInOf(THIS_MONTH)).to.deep.equal({ state: "running", toCheckIn: 0 });
    expect(asked).to.deep.equal(["2026-10"]);
  });

  it("counts this year's checked-in months and names the month in progress", async function () {
    const { service } = fakeService({ counts: { "2026-01": 0, "2026-02": 1, "2026-03": 0 } });
    expect(await service.yearCheckIn(2026)).to.deep.equal({ checkedIn: 2, running: THIS_MONTH });
  });

  it("names no month in progress for a year that has ended", async function () {
    const { service } = fakeService({ counts: { "2025-12": 0 }, thisMonth: "2026-02" });
    expect(await service.yearCheckIn(2025)).to.deep.equal({ checkedIn: 1, running: null });
  });
});

describe("MonthStateService on the household's data (#2630)", function () {
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("month-state-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    await container.get("accountService").createAccount("State Checking", "cash");
    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-04,Corner shop,-42.50,State Checking,Groceries,1457.50"].join("\n"),
    );
  });

  after(async function () {
    await dbManager.close();
  });

  function stateService() {
    const days = container.get("daysPageService");
    return new MonthStateService({
      householdClock: { currentMonth: async () => THIS_MONTH },
      transactionMonths: () => container.get("transactionService").getTransactionMonths(),
      countToCheckIn: (month) => days.countToCheckIn(month),
    });
  }

  async function reviewEverything(month) {
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(month);
    await container.get("reconciliationService").bulkMarkAsReviewed(
      reconciliation.unmatched_forecasts.map((f) => ({ forecastId: f.forecast_id, occurrenceMonth: f.occurrence_month ?? month })),
      reconciliation.unmatched_transactions.map((t) => t.transaction_id),
      month,
    );
  }

  it("is registered in the service container", function () {
    expect(container.get("monthStateService")).to.be.instanceOf(MonthStateService);
  });

  it("checks a month in once everything in it is reviewed, and sends it back when a new charge lands in it", async function () {
    const service = stateService();
    expect(await service.stateOf("2026-11")).to.equal("checking-in");

    await reviewEverything("2026-11");
    expect(await service.stateOf("2026-11")).to.equal("checked-in");

    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-20,Late sync charge,-15.00,State Checking,Groceries,1442.50"].join("\n"),
    );
    expect(await service.stateOf("2026-11")).to.equal("checking-in");
  });

  it("checks an ended month in while a plan item in it was never seen; Needs Review lists it as missed and leaves it out of the count (#2670, #2677)", async function () {
    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-10-06,Corner shop,-30.00,State Checking,Groceries,1500.00"].join("\n"),
    );
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes, target_month) VALUES ('Streaming', -15, 'monthly', 'cash', 'Netflix', '2026-10')",
    );
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation("2026-10");
    await container.get("reconciliationService").bulkMarkAsReviewed([], reconciliation.unmatched_transactions.map((t) => t.transaction_id), "2026-10");
    const clock = sinon.useFakeTimers({ now: new Date("2026-12-10T12:00:00Z"), toFake: ["Date"], shouldClearNativeTimers: true });
    try {
      expect(await container.get("monthStateService").stateOf("2026-10")).to.equal("checked-in");
      expect(await container.get("daysPageService").countReview("2026-10")).to.equal(0);
    } finally {
      clock.restore();
    }
  });
});
