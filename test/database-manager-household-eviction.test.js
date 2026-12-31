/**
 * DatabaseManager — bounded eviction for open household connections (Issue #97)
 *
 * The household instance map never evicted and never closed connections on
 * removal — fine for a short-lived test process, but would leak file handles
 * and memory in a long-running multi-tenant server.
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

function uniqueHouseholdId(label) {
  return `hh-evict-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
}

const TEST_DIR = path.join(__dirname, "data");

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `evict-${label}-${Date.now()}-${process.pid}.sqlite`);
}

/**
 * SQLite file handles can linger briefly after close() on Windows. Best-effort
 * cleanup: retry, then warn and move on rather than failing the suite over
 * disk hygiene for a gitignored test artifact.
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

describe("DatabaseManager bounded household eviction", function () {
  this.timeout(20000);

  let originalTestDbPath;
  const householdDirsToClean = [];

  before(function () {
    // Household paths resolve against the effective TEST_DB_PATH root and
    // throw without it under NODE_ENV=test, so no household is ever written
    // into the real production data directory.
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
    DatabaseManager.setHouseholdInstanceCap(DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP);
    for (const id of DatabaseManager.getOpenHouseholdIds()) {
      try {
        await DatabaseManager.clearHouseholdInstance(id);
      } catch (_) { /* ignore cleanup errors */ }
    }
    while (householdDirsToClean.length) {
      await rmDirWithRetry(householdDirsToClean.pop());
    }
  });

  /** Opens a household and remembers its directory so afterEach can remove it. */
  function openHousehold(householdId) {
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    householdDirsToClean.push(path.dirname(manager.getDatabasePath()));
    return manager;
  }

  it("has a sane default cap on concurrently-open household instances", function () {
    expect(DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP).to.be.a("number");
    expect(DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP).to.be.greaterThan(0);
  });

  it("is configurable via setHouseholdInstanceCap", async function () {
    DatabaseManager.setHouseholdInstanceCap(2);

    const idA = uniqueHouseholdId("cfg-a");
    const idB = uniqueHouseholdId("cfg-b");
    const idC = uniqueHouseholdId("cfg-c");

    const managerA = openHousehold(idA);
    await managerA.waitUntilReady();
    openHousehold(idB);
    openHousehold(idC);

    // Eviction closes before it deletes the registry entry, so the registry
    // settles asynchronously.
    await DatabaseManager.settlePendingEvictions();

    expect(DatabaseManager.getOpenHouseholdIds()).to.have.lengthOf(2);
    expect(DatabaseManager.getOpenHouseholdIds()).to.not.include(idA);
  });

  it("evicts the least-recently-used household once the cap is exceeded", async function () {
    DatabaseManager.setHouseholdInstanceCap(2);

    const idA = uniqueHouseholdId("lru-a");
    const idB = uniqueHouseholdId("lru-b");
    const idC = uniqueHouseholdId("lru-c");

    const managerA = openHousehold(idA);
    await managerA.waitUntilReady();
    const managerB = openHousehold(idB);
    await managerB.waitUntilReady();

    // Touch A again so B becomes the least-recently-used.
    openHousehold(idA);

    const managerC = openHousehold(idC);
    await managerC.waitUntilReady();
    await DatabaseManager.settlePendingEvictions();

    const openIds = DatabaseManager.getOpenHouseholdIds();
    expect(openIds).to.include(idA);
    expect(openIds).to.include(idC);
    expect(openIds).to.not.include(idB);
  });

  it("properly closes the connection before evicting it (unlike clearTestInstance)", async function () {
    DatabaseManager.setHouseholdInstanceCap(1);

    const idA = uniqueHouseholdId("close-a");
    const idB = uniqueHouseholdId("close-b");

    const managerA = openHousehold(idA);
    await managerA.waitUntilReady();

    // Insert data and force a WAL checkpoint by inspecting the file directly
    // isn't necessary here — we just prove the underlying connection was
    // actually closed, not merely dropped from the map, by confirming a
    // fresh waitUntilReady() on the SAME evicted instance object still works
    // (i.e. it reopens cleanly rather than operating on a stale handle).
    await managerA.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["EvictedHousehold", "cash"],
    );

    openHousehold(idB); // triggers eviction of A
    await DatabaseManager.settlePendingEvictions();

    expect(DatabaseManager.getOpenHouseholdIds()).to.not.include(idA);

    // Reopening the evicted household must work correctly, proving the old
    // connection was cleanly closed (not leaked) before eviction.
    const reopenedA = openHousehold(idA);
    await reopenedA.waitUntilReady();

    const rows = await reopenedA.allAsync(
      "SELECT name FROM accounts WHERE name = ?",
      ["EvictedHousehold"],
    );
    expect(rows).to.have.lengthOf(1);
  });

  it("an evicted-then-reopened household still works correctly for further reads and writes", async function () {
    DatabaseManager.setHouseholdInstanceCap(1);

    const idA = uniqueHouseholdId("reopen-a");
    const idB = uniqueHouseholdId("reopen-b");

    const managerA = openHousehold(idA);
    await managerA.waitUntilReady();
    await managerA.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["Before Eviction", "cash"],
    );

    openHousehold(idB); // evicts A

    const reopenedA = openHousehold(idA);
    await reopenedA.waitUntilReady();
    await reopenedA.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["After Reopen", "cash"],
    );

    const rows = await reopenedA.allAsync("SELECT name FROM accounts ORDER BY name");
    expect(rows.map((r) => r.name)).to.deep.equal(["After Reopen", "Before Eviction"]);
  });

  it("never evicts a household with an operation in flight", async function () {
    // Eviction picks a victim by map position alone. Without an in-flight
    // guard it closes a connection that live code is still using: repositories
    // cache their DatabaseManager for their whole lifetime, so an evicted
    // instance is routinely still held and queried.
    DatabaseManager.setHouseholdInstanceCap(1);

    const busy = uniqueHouseholdId("busy");
    const other = uniqueHouseholdId("other");
    const busyManager = openHousehold(busy);
    await busyManager.waitUntilReady();

    let insideError = null;
    await busyManager.executeTransaction(async () => {
      // Resolving a second household here would evict `busy` (cap is 1).
      openHousehold(other);
      await new Promise((r) => setTimeout(r, 150));
      await busyManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["InsideTx", "cash"],
      );
    }).catch((err) => {
      insideError = err;
    });

    expect(insideError, insideError && insideError.message).to.equal(null);
  });

  it("does not leave a half-applied transaction behind when eviction races a write", async function () {
    // The failure mode this guards: executeTransaction captures the handle
    // once and awaits across BEGIN/COMMIT. If the connection is closed
    // mid-transaction, COMMIT *and* its fallback ROLLBACK both throw — and
    // the pending write has been observed to persist anyway. A transaction
    // that reports failure must not leave rows behind.
    DatabaseManager.setHouseholdInstanceCap(1);

    const idA = uniqueHouseholdId("atomic");
    const idB = uniqueHouseholdId("evictor");
    const managerA = openHousehold(idA);
    await managerA.waitUntilReady();
    await managerA.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["Before", "cash"],
    );

    let txFailed = false;
    await managerA.executeTransaction(async () => {
      openHousehold(idB);
      await new Promise((r) => setTimeout(r, 150));
      await managerA.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["InsideTx", "cash"],
      );
    }).catch(() => {
      txFailed = true;
    });

    const rows = await managerA.allAsync("SELECT name FROM accounts ORDER BY name");
    const names = rows.map((r) => r.name);
    if (txFailed) {
      expect(names, "a failed transaction must not leave rows behind").to.not.include("InsideTx");
    } else {
      expect(names).to.include("InsideTx");
    }
  });
});
