/**
 * Server-mode restore without a process restart (Issue #112)
 *
 * applyImmediately restore must:
 * - Serve the restored data to the very next request for that household,
 *   with no restart of the process.
 * - Wait out any query already in flight on that household's connection
 *   before swapping the file, rather than racing it.
 * - Reject a second concurrent restore for the same household instead of
 *   racing the first.
 * - Leave every other household's open connection completely unaffected.
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");

function uniqueHouseholdId(label) {
  return `hh-restore-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
}

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `restore-${label}-${Date.now()}-${process.pid}.sqlite`);
}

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

describe("DatabaseManager server-mode restore (no restart required)", function () {
  this.timeout(30000);

  const opened = [];
  const householdDirsToClean = [];
  let originalTestDbPath;

  before(function () {
    originalTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = testDbPath("suite-default");
  });

  after(function () {
    if (originalTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = originalTestDbPath;
  });

  afterEach(async function () {
    while (opened.length) {
      const { manager, householdId } = opened.pop();
      try {
        await manager.close();
      } catch (_) {
        /* best effort cleanup */
      }
      if (householdId) {
        try {
          DatabaseManager.clearHouseholdInstance(householdId);
        } catch (_) {
          /* best effort cleanup */
        }
      }
    }
    while (householdDirsToClean.length) {
      await rmDirWithRetry(householdDirsToClean.pop());
    }
  });

  function openHousehold(householdId) {
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager, householdId });
    householdDirsToClean.push(path.dirname(manager.getDatabasePath()));
    return manager;
  }

  it("serves restored data on the very next request, with no restart", async function () {
    const householdId = uniqueHouseholdId("basic");
    const manager = openHousehold(householdId);
    await manager.waitUntilReady();

    await manager.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");
    await manager.runAsync("INSERT INTO marker (value) VALUES ('before-restore')");

    const backupPath = path.join(TEST_DIR, `marker-backup-${Date.now()}.sqlite`);
    await manager.backup(backupPath);

    await manager.runAsync("DELETE FROM marker");
    await manager.runAsync("INSERT INTO marker (value) VALUES ('after-restore-not-yet-applied')");

    await manager.restoreFromBackup(backupPath, { applyImmediately: true });

    // No manager.close()/reopen ceremony here — this simulates the very next
    // HTTP request resolving the same instance via getInstanceForHousehold()
    // and querying it directly, exactly as requestServices does.
    const rows = await manager.allAsync("SELECT value FROM marker");
    expect(rows.map((r) => r.value)).to.deep.equal(["before-restore"]);

    fs.unlinkSync(backupPath);
  });

  it("waits for an in-flight write to finish before swapping the file", async function () {
    const householdId = uniqueHouseholdId("inflight");
    const manager = openHousehold(householdId);
    await manager.waitUntilReady();

    await manager.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");
    await manager.runAsync("INSERT INTO marker (value) VALUES ('backed-up')");

    const backupPath = path.join(TEST_DIR, `marker-backup-inflight-${Date.now()}.sqlite`);
    await manager.backup(backupPath);

    // Kick off a slow-ish write and a restore back-to-back, without awaiting
    // the write first — restoreFromBackup must drain it, not race it.
    const writePromise = manager.runAsync(
      "INSERT INTO marker (value) VALUES ('in-flight-at-restore-time')",
    );
    const restorePromise = manager.restoreFromBackup(backupPath, {
      applyImmediately: true,
    });

    await Promise.all([writePromise, restorePromise]);

    const rows = await manager.allAsync("SELECT value FROM marker");
    expect(rows.map((r) => r.value)).to.deep.equal(["backed-up"]);

    fs.unlinkSync(backupPath);
  });

  it("rejects a second concurrent restore for the same household", async function () {
    const householdId = uniqueHouseholdId("concurrent");
    const manager = openHousehold(householdId);
    await manager.waitUntilReady();
    await manager.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");

    const backupPath = path.join(TEST_DIR, `marker-backup-concurrent-${Date.now()}.sqlite`);
    await manager.backup(backupPath);

    const firstRestore = manager.restoreFromBackup(backupPath, { applyImmediately: true });
    let secondError = null;
    try {
      await manager.restoreFromBackup(backupPath, { applyImmediately: true });
    } catch (err) {
      secondError = err;
    }

    await firstRestore;

    expect(secondError).to.not.equal(null);
    expect(secondError.message).to.match(/restore is already in progress/i);

    fs.unlinkSync(backupPath);
  });

  it("skips a mid-restore household as an eviction victim instead of racing it", async function () {
    const householdId = uniqueHouseholdId("evict-race");
    const manager = openHousehold(householdId);
    await manager.waitUntilReady();
    await manager.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");
    await manager.runAsync("INSERT INTO marker (value) VALUES ('backed-up')");

    const backupPath = path.join(TEST_DIR, `marker-backup-evict-${Date.now()}.sqlite`);
    await manager.backup(backupPath);

    const originalCap = DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP;
    DatabaseManager.setHouseholdInstanceCap(1);
    try {
      const restorePromise = manager.restoreFromBackup(backupPath, { applyImmediately: true });

      // Opening a second household while the first is mid-restore would, pre-fix,
      // push the registry over the cap-of-1 and evict the mid-restore instance —
      // racing restoreFromBackup's own close()-and-file-swap.
      const otherId = uniqueHouseholdId("evict-race-other");
      openHousehold(otherId);
      const other = DatabaseManager.getInstanceForHousehold(otherId);
      await other.waitUntilReady();

      await restorePromise;

      // The restored instance must still be the SAME object registered under
      // its id — eviction racing the restore would have removed and replaced
      // it, and this getInstanceForHousehold() call would return a fresh one
      // instead of observing the original's post-restore state directly.
      expect(DatabaseManager.getInstanceForHousehold(householdId)).to.equal(manager);

      const rows = await manager.allAsync("SELECT value FROM marker");
      expect(rows.map((r) => r.value)).to.deep.equal(["backed-up"]);
    } finally {
      DatabaseManager.setHouseholdInstanceCap(originalCap);
    }

    fs.unlinkSync(backupPath);
  });

  it("leaves another household's open connection completely unaffected", async function () {
    const idA = uniqueHouseholdId("iso-restore-a");
    const idB = uniqueHouseholdId("iso-restore-b");
    const managerA = openHousehold(idA);
    const managerB = openHousehold(idB);

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    await managerA.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");
    await managerA.runAsync("INSERT INTO marker (value) VALUES ('household-a-backup')");
    const backupPath = path.join(TEST_DIR, `marker-backup-iso-${Date.now()}.sqlite`);
    await managerA.backup(backupPath);

    await managerB.runAsync("CREATE TABLE IF NOT EXISTS marker (value TEXT)");
    await managerB.runAsync("INSERT INTO marker (value) VALUES ('household-b-untouched')");

    await managerA.restoreFromBackup(backupPath, { applyImmediately: true });

    const rowsB = await managerB.allAsync("SELECT value FROM marker");
    expect(rowsB.map((r) => r.value)).to.deep.equal(["household-b-untouched"]);

    fs.unlinkSync(backupPath);
  });
});
