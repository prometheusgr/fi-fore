// The pending spend Cash Status leaves out comes from each linked cash account's latest snapshot (#1889).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const TODAY = "2026-11-10";
const MONTH = "2026-11";

describe("Cash Status pending spend data (#1889)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;
  let checking;
  let savings;
  let card;
  let csvOnly;

  before(async function () {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("cash-status-pending-spend"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    const accounts = container.get("accountService");
    checking = (await accounts.createAccount("Checking", "cash")).accountId;
    savings = (await accounts.createAccount("Savings", "cash")).accountId;
    card = (await accounts.createAccount("Visa", "credit")).accountId;
    csvOnly = (await accounts.createAccount("Cash Box", "cash")).accountId;
  });

  after(async function () {
    clock.restore();
    await dbManager.close();
  });

  const record = (accountId, date, pendingTotal, pendingCount) =>
    container.get("bankBalanceService").recordSnapshot(accountId, 1000, date, pendingTotal, pendingCount);

  it("lists each cash account's latest pending total and count, newest snapshot only", async function () {
    await record(checking, "2026-11-08", -50, 1);
    await record(checking, "2026-11-09", -300, 2);
    await record(savings, "2026-11-09", 0, 0);
    await record(card, "2026-11-09", -80, 1);

    const pending = await container.get("bankBalanceService").getPendingOnCashAccounts();

    expect(pending).to.deep.equal([{ accountName: "Checking", amount: -300, count: 2 }]);
  });

  it("is empty for an account with no snapshot (CSV only)", async function () {
    const names = (await container.get("bankBalanceService").getPendingOnCashAccounts()).map((line) => line.accountName);

    expect(names).not.to.include("Cash Box");
    expect(csvOnly).to.be.a("number");
  });

  it("reaches this month's cash position, and no other month's", async function () {
    const days = container.get("daysPageService");
    const position = async (month, types) =>
      days.getCashPosition(month, types, await container.get("reconciliationService").getMonthlyReconciliation(month, types));

    expect((await position(MONTH, ["cash"])).pendingSpend).to.deep.equal([{ accountName: "Checking", amount: -300, count: 2 }]);
    expect((await position("2026-10", ["cash"])).pendingSpend).to.deep.equal([]);
    expect((await position("2026-12", ["cash"])).pendingSpend).to.deep.equal([]);
    expect((await position(MONTH, ["credit"])).pendingSpend).to.deep.equal([]);
  });

  it("changes no cash figure", async function () {
    const days = container.get("daysPageService");
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(MONTH, ["cash"]);
    const withPending = await days.getCashPosition(MONTH, ["cash"], reconciliation);
    await dbManager.runAsync("UPDATE bank_balance_snapshots SET pending_total = 0, pending_count = 0");
    const without = await days.getCashPosition(MONTH, ["cash"], reconciliation);

    expect(withPending.accountBalances).to.deep.equal(without.accountBalances);
    expect(withPending.cashForecastData).to.deep.equal(without.cashForecastData);
    expect(without.pendingSpend).to.deep.equal([]);
  });
});
