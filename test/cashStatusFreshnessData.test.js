// Days and Home carry the same freshness for the current month's cash position (#1885).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const TODAY = "2026-11-25";
const MONTH = "2026-11";

describe("Cash Status freshness data (#1885)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;

  before(async function () {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("cash-status-freshness"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    const checking = (await container.get("accountService").createAccount("Checking", "cash")).accountId;
    await container.get("accountService").createAccount("Cash Box", "cash");
    await container.get("bankLiveConnectionService").createConnection(checking, "simplefin", "EXT-FRESH-1");
    await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-11-14 09:00:00', sync_status = 'connected' WHERE account_id = ?", [checking]);
  });

  after(async function () {
    clock.restore();
    await dbManager.close();
  });

  const position = async (month, types) =>
    container
      .get("daysPageService")
      .getCashPosition(month, types, await container.get("reconciliationService").getMonthlyReconciliation(month, types));

  it("names the cash accounts behind a stale figure for this month", async function () {
    const { freshness } = await position(MONTH, ["cash"]);

    expect(freshness.asOf).to.equal("2026-11-14 09:00:00");
    expect(freshness.stale).to.deep.equal([
      { accountName: "Cash Box", kind: "never", lastDataAt: null, linked: false },
      { accountName: "Checking", kind: "old", lastDataAt: "2026-11-14 09:00:00", linked: true },
    ]);
  });

  it("is absent for other months and when cash is not shown", async function () {
    expect((await position("2026-10", ["cash"])).freshness).to.equal(undefined);
    expect((await position(MONTH, ["credit"])).freshness).to.equal(undefined);
  });

  it("reaches Home's Cash Status too", async function () {
    expect((await container.get("daysPageService").getCashStatus(MONTH)).freshness.stale).to.have.length(2);
  });

  it("changes no cash figure", async function () {
    const before = await position(MONTH, ["cash"]);
    await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-11-25 08:00:00'");
    const after = await position(MONTH, ["cash"]);

    expect(after.accountBalances).to.deep.equal(before.accountBalances);
    expect(after.cashForecastData).to.deep.equal(before.cashForecastData);
    expect(after.freshness.stale.map((a) => a.accountName)).to.deep.equal(["Cash Box"]);
  });
});
