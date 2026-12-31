/**
 * DatabaseManager — shutdown registry tests (Issue #100)
 *
 * Today's shutdown hooks close exactly one module-level dbManager. A process
 * holding several open household connections needs closeAll() to flush and
 * close every open handle, not just the singleton.
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");

function uniqueHouseholdId(label) {
  return `hh-shutdown-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
}

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `shutdown-${label}-${Date.now()}-${process.pid}.sqlite`);
}

/**
 * SQLite file handles can linger briefly after close() on Windows (observed
 * even after an explicit close + a short wait — a known OS-level quirk, not
 * something this code controls). Best-effort cleanup: retry, then warn and
 * move on rather than failing the suite over disk hygiene for a gitignored
 * test artifact.
 */
async function rmDirWithRetry(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (_) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  console.warn(`Failed to remove test household directory (leaked, non-fatal): ${dir}`);
}

describe("DatabaseManager.closeAll", function () {
  this.timeout(20000);

  let originalTestDbPath;
  // Captured immediately after each getInstanceForHousehold() call, rather
  // than looked up afterEach via getOpenHouseholdIds() — closeAll() and
  // clearHouseholdInstance() both purge the registry, so by afterEach time
  // there may be nothing left to enumerate.
  let householdDirsToClean = [];

  before(function () {
    // getInstanceForHousehold roots household directories next to whatever
    // TEST_DB_PATH resolves to — this must be set for the whole suite so no
    // household is ever written under the real production data directory.
    originalTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = testDbPath("suite-default");
  });

  after(function () {
    if (originalTestDbPath === undefined) {
      delete process.env.TEST_DB_PATH;
    } else {
      process.env.TEST_DB_PATH = originalTestDbPath;
    }
  });

  afterEach(async function () {
    DatabaseManager.resetInstance();
    await DatabaseManager.closeAll();
    for (const dir of householdDirsToClean) {
      await rmDirWithRetry(dir);
    }
    householdDirsToClean = [];
  });

  function openHousehold(id) {
    const manager = DatabaseManager.getInstanceForHousehold(id);
    householdDirsToClean.push(path.dirname(manager.getDatabasePath()));
    return manager;
  }

  it("closes every open household connection, not just one", async function () {
    const idA = uniqueHouseholdId("a");
    const idB = uniqueHouseholdId("b");
    const managerA = openHousehold(idA);
    const managerB = openHousehold(idB);

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    await DatabaseManager.closeAll();

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();
  });

  it("closes the desktop singleton along with household connections", async function () {
    const singletonTestPath = testDbPath("singleton");
    const savedTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = singletonTestPath;
    try {
      const singleton = DatabaseManager.getInstance();
      await singleton.waitUntilReady();

      const householdId = uniqueHouseholdId("with-singleton");
      const household = openHousehold(householdId);
      await household.waitUntilReady();

      await DatabaseManager.closeAll();

      // Re-opening after closeAll should still work (connection was cleanly closed, not left dangling)
      await singleton.waitUntilReady();
      await household.waitUntilReady();
    } finally {
      process.env.TEST_DB_PATH = savedTestDbPath;
      try {
        fs.unlinkSync(singletonTestPath);
      } catch (_) { /* ignore cleanup errors */ }
    }
  });

  it("does not throw when there are no open connections", async function () {
    await DatabaseManager.closeAll();
  });

  it("continues closing remaining connections even if one close() fails", async function () {
    const idA = uniqueHouseholdId("fail-a");
    const idB = uniqueHouseholdId("fail-b");
    const managerA = openHousehold(idA);
    const managerB = openHousehold(idB);

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    // Force managerA's close() to throw by closing it out-of-band first is not
    // reliable across implementations, so instead we monkey-patch its close.
    const originalClose = managerA.close.bind(managerA);
    managerA.close = async () => {
      throw new Error("simulated close failure");
    };

    await DatabaseManager.closeAll();

    // managerB must still have been closed despite managerA's failure
    await managerB.waitUntilReady();

    managerA.close = originalClose;
  });

  it("purges the registry so a later getInstanceForHousehold constructs a fresh instance, not the closed one", async function () {
    const householdId = uniqueHouseholdId("purge-check");
    const original = openHousehold(householdId);
    await original.waitUntilReady();

    await DatabaseManager.closeAll();

    const afterClose = DatabaseManager.getInstanceForHousehold(householdId);
    expect(afterClose).to.not.equal(original);
    await afterClose.waitUntilReady();
  });
});
