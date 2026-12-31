const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
const { countMonthNeedsReview } = require("../dist/services/needsReviewGroups");
const { ReviewCountCache } = require("../dist/services/ReviewCountCache");
const BetterSqlite3 = require("better-sqlite3");

const ENDED = addMonths(getCurrentMonth(), -2);
const THIS_MONTH = getCurrentMonth();

async function freshCount(container, month, ended) {
  const reconciliationService = container.get("reconciliationService");
  const reconciliation = await reconciliationService.getMonthlyReconciliation(month);
  const [suggestions, offAmount] = await Promise.all([
    reconciliationService.generateShownMatchSuggestions(month, undefined, reconciliation, { withEvidence: false }),
    container.get("surpriseService").getOffAmount(reconciliation),
  ]);
  return countMonthNeedsReview(reconciliation, suggestions, offAmount, ended);
}

async function openHousehold(name, rows) {
  const dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(name));
  await dbManager.waitUntilReady();
  const container = ServiceContainer.forDatabase(dbManager);
  await container.get("accountService").createAccount("Cache Checking", "cash");
  await importRows(container, rows);
  return { dbManager, container };
}

function importRows(container, rows) {
  return container.get("transactionService").importTransactions(["date,description,amount,account,category,balance", ...rows].join("\n"));
}

// Server mode builds a container per request; the count has to survive that.
function nextRequest(dbManager) {
  return ServiceContainer.forDatabase(dbManager).get("daysPageService");
}

describe("DatabaseManager.changeStamp (#2672)", function () {
  let dbManager;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("change-stamp"));
    await dbManager.waitUntilReady();
  });

  after(async function () {
    await dbManager.close();
  });

  it("stays the same across reads", async function () {
    const before = await dbManager.changeStamp();
    await dbManager.allAsync("SELECT * FROM transactions");
    expect(await dbManager.changeStamp()).to.equal(before);
  });

  it("moves on every write", async function () {
    const before = await dbManager.changeStamp();
    await dbManager.runAsync("INSERT INTO user_preferences (preference_key, preference_value) VALUES ('stamp-test', '1')");
    expect(await dbManager.changeStamp()).to.not.equal(before);
  });

  it("is null inside an open transaction, so nothing read there is kept", async function () {
    const inside = await dbManager.executeTransaction(() => dbManager.changeStamp());
    expect(inside).to.equal(null);
  });

  it("moves when the connection reopens, as after a restore", async function () {
    const before = await dbManager.changeStamp();
    await dbManager.close();
    expect(await dbManager.changeStamp()).to.not.equal(before);
  });
});

describe("Cached Needs review counts (#2672)", function () {
  let household;

  beforeEach(async function () {
    household = await openHousehold("review-count-cache", [
      `${ENDED}-05,Corner shop,-42.50,Cache Checking,Groceries,1457.50`,
      `${ENDED}-12,Hardware store,-18.00,Cache Checking,Home,1439.50`,
    ]);
  });

  afterEach(async function () {
    await household.dbManager.close();
  });

  it("counts a month once while the household's data stays the same", async function () {
    const { dbManager, container } = household;
    const first = await container.get("daysPageService").countToCheckIn(ENDED);

    const daysPage = nextRequest(dbManager);
    const spy = sinon.spy(daysPage.services.reconciliationService, "getMonthlyReconciliation");
    expect(await daysPage.countToCheckIn(ENDED)).to.equal(first);
    expect(await daysPage.countReview(ENDED)).to.be.a("number");
    expect(await nextRequest(dbManager).countReview(ENDED)).to.be.a("number");
    // The first count's reconciliation is kept too (#2678), so later counts reconcile nothing.
    expect(spy.callCount).to.equal(0);
  });

  it("works a month out once when several reads ask for it at the same moment (#2682)", async function () {
    const { dbManager } = household;
    const daysPage = nextRequest(dbManager);
    const spy = sinon.spy(daysPage.services.reconciliationService, "getMonthlyReconciliation");
    const counts = await Promise.all([daysPage.countToCheckIn(ENDED), daysPage.countToCheckIn(ENDED), daysPage.countToCheckIn(ENDED)]);
    expect(counts.every((c) => typeof c === "number")).to.equal(true);
    expect(spy.callCount).to.equal(1);
  });

  it("counts a new transaction in the month on the next read", async function () {
    const { dbManager, container } = household;
    const before = await nextRequest(dbManager).countToCheckIn(ENDED);
    await importRows(container, [`${ENDED}-20,Bakery,-6.00,Cache Checking,Groceries,1433.50`]);
    const after = await nextRequest(dbManager).countToCheckIn(ENDED);
    expect(after).to.equal(before + 1);
    expect(after).to.equal(await freshCount(container, ENDED, true));
  });

  it("counts a match on the next read", async function () {
    const { dbManager, container } = household;
    const plan = await container.get("forecastService").createForecastItem({
      category: "Groceries",
      notes: "Corner shop",
      amount: -42.5,
      frequency: "once",
      target_month: ENDED,
    });
    const before = await nextRequest(dbManager).countToCheckIn(ENDED);
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(ENDED);
    const shop = reconciliation.unmatched_transactions.find((t) => t.description === "Corner shop");
    await container.get("matchingService").createMatch(plan.id, shop.transaction_id);
    const after = await nextRequest(dbManager).countToCheckIn(ENDED);
    expect(after).to.be.below(before);
    expect(after).to.equal(await freshCount(container, ENDED, true));
  });

  it("counts a plan edit on the next read", async function () {
    const { dbManager, container } = household;
    const before = await nextRequest(dbManager).countReview(THIS_MONTH);
    await container.get("forecastService").createForecastItem({ category: "Home", notes: "Plumber", amount: -120, frequency: "once", target_month: THIS_MONTH });
    const after = await nextRequest(dbManager).countReview(THIS_MONTH);
    expect(after).to.equal(before + 1);
    expect(after).to.equal(await freshCount(container, THIS_MONTH, false));
  });

  it("counts a commit from another connection on the next read", async function () {
    const { dbManager, container } = household;
    const before = await nextRequest(dbManager).countToCheckIn(ENDED);
    const other = new BetterSqlite3(dbManager.getDatabasePath());
    try {
      other.prepare("DELETE FROM transactions WHERE description = 'Hardware store'").run();
    } finally {
      other.close();
    }
    const after = await nextRequest(dbManager).countToCheckIn(ENDED);
    expect(after).to.equal(before - 1);
    expect(after).to.equal(await freshCount(container, ENDED, true));
  });

  it("keeps nothing counted inside a write that is rolled back", async function () {
    const { dbManager } = household;
    const before = await nextRequest(dbManager).countToCheckIn(ENDED);
    let inside;
    await dbManager
      .executeTransaction(async () => {
        await dbManager.runAsync("DELETE FROM transactions WHERE description = 'Hardware store'");
        inside = await nextRequest(dbManager).countToCheckIn(ENDED);
        throw new Error("roll back");
      })
      .catch(() => {});
    expect(inside).to.equal(before - 1);
    expect(await nextRequest(dbManager).countToCheckIn(ENDED)).to.equal(before);
  });

  it("never shares a count between two households", async function () {
    const other = await openHousehold("review-count-cache-other", [`${ENDED}-05,Corner shop,-42.50,Cache Checking,Groceries,1457.50`]);
    try {
      const mine = await nextRequest(household.dbManager).countToCheckIn(ENDED);
      const theirs = await nextRequest(other.dbManager).countToCheckIn(ENDED);
      expect(mine).to.equal(await freshCount(household.container, ENDED, true));
      expect(theirs).to.equal(await freshCount(other.container, ENDED, true));
      expect(theirs).to.not.equal(mine);
    } finally {
      await other.dbManager.close();
    }
  });
});

describe("ReviewCountCache (#2672)", function () {
  function stampedSource() {
    const source = { stamp: 1, changeStamp: async () => String(source.stamp) };
    return source;
  }

  it("answers a count that a write landed during, but counts again on the next read", async function () {
    const source = stampedSource();
    const cache = new ReviewCountCache(source);
    let computed = 0;
    const compute = async () => {
      computed += 1;
      if (computed === 1) source.stamp += 1;
      return computed;
    };
    expect(await cache.count("k", compute)).to.equal(1);
    expect(await cache.count("k", compute)).to.equal(2);
    expect(await cache.count("k", compute)).to.equal(2);
  });

  it("shares one in-flight read between callers asking for the same key at once (#2682)", async function () {
    const cache = new ReviewCountCache(stampedSource());
    let computed = 0;
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const compute = async () => {
      computed += 1;
      await gate;
      return 5;
    };
    const readers = [cache.read("k", compute), cache.read("k", compute), cache.count("k", compute)];
    await new Promise((resolve) => setImmediate(resolve));
    release();
    expect(await Promise.all(readers)).to.deep.equal([5, 5, 5]);
    expect(computed).to.equal(1);
  });

  it("keeps different keys apart while they are in flight (#2682)", async function () {
    const cache = new ReviewCountCache(stampedSource());
    const [a, b] = await Promise.all([cache.read("a", async () => 1), cache.read("b", async () => 2)]);
    expect([a, b]).to.deep.equal([1, 2]);
  });

  it("does not hand a read that began before a write to a reader that began after it (#2682)", async function () {
    const source = stampedSource();
    const cache = new ReviewCountCache(source);
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const slow = cache.read("k", async () => {
      await gate;
      return "old";
    });
    await new Promise((resolve) => setImmediate(resolve));
    source.stamp += 1;
    expect(await cache.read("k", async () => "new")).to.equal("new");
    release();
    expect(await slow).to.equal("old");
  });

  it("does not keep a rejected in-flight read, so the next caller reads again (#2682)", async function () {
    const cache = new ReviewCountCache(stampedSource());
    const failing = async () => {
      throw new Error("boom");
    };
    const results = await Promise.allSettled([cache.read("k", failing), cache.read("k", failing)]);
    expect(results.map((r) => r.status)).to.deep.equal(["rejected", "rejected"]);
    expect(await cache.read("k", async () => 9)).to.equal(9);
  });

  it("still answers when the database closes before the count is kept", async function () {
    const source = stampedSource();
    const cache = new ReviewCountCache(source);
    let calls = 0;
    source.changeStamp = async () => {
      calls += 1;
      if (calls === 2) throw new Error("closing");
      return "1";
    };
    expect(await cache.count("k", async () => 7)).to.equal(7);
  });
});
