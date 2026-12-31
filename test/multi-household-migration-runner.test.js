/**
 * MultiHouseholdMigrationRunner — orchestration across all known household
 * database files (Issue #101).
 *
 * MigrationRunner itself needs no changes — it already operates on whatever
 * connection it's handed and stores its version ledger inside the file being
 * migrated. This orchestration loop applies pending migrations across every
 * known household file at deploy time, with per-file logging so concurrent
 * migrations in one process log stream stay distinguishable, and a failure
 * in one household does not block the others from completing.
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  MultiHouseholdMigrationRunner,
} = require("../dist/database/MultiHouseholdMigrationRunner");

function uniqueHouseholdId(label) {
  return `hh-migrate-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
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

describe("MultiHouseholdMigrationRunner", function () {
  this.timeout(30000);

  const createdIds = [];
  let originalTestDbPath;
  let suiteRoot;

  before(function () {
    // runAll() enumerates EVERY household directory under the households
    // root. Point TEST_DB_PATH at a directory unique to this suite, so the
    // run sees only the households these tests seed — not the accumulated
    // leftovers of every other household suite, and never production data.
    originalTestDbPath = process.env.TEST_DB_PATH;
    suiteRoot = path.join(
      __dirname,
      "data",
      `migrate-suite-${Date.now()}-${process.pid}`,
    );
    fs.mkdirSync(suiteRoot, { recursive: true });
    process.env.TEST_DB_PATH = path.join(suiteRoot, "root.sqlite");
  });

  after(async function () {
    if (originalTestDbPath === undefined) {
      delete process.env.TEST_DB_PATH;
    } else {
      process.env.TEST_DB_PATH = originalTestDbPath;
    }
    await rmDirWithRetry(suiteRoot);
  });

  afterEach(async function () {
    while (createdIds.length) {
      const id = createdIds.pop();
      const manager = DatabaseManager.getInstanceForHousehold(id);
      const dbDir = path.dirname(manager.getDatabasePath());
      try {
        await manager.close();
      } catch (_) { /* ignore cleanup errors */ }
      try {
        await DatabaseManager.clearHouseholdInstance(id);
      } catch (_) { /* ignore cleanup errors */ }
      await rmDirWithRetry(dbDir);
    }
  });

  async function seedHousehold(label) {
    const id = uniqueHouseholdId(label);
    createdIds.push(id);
    const manager = DatabaseManager.getInstanceForHousehold(id);
    await manager.waitUntilReady();
    return { id, manager };
  }

  it("discovers and migrates every known household database file", async function () {
    const { id: idA } = await seedHousehold("discover-a");
    const { id: idB } = await seedHousehold("discover-b");

    const runner = new MultiHouseholdMigrationRunner();
    const result = await runner.runAll();

    expect(result.householdResults.map((r) => r.householdId)).to.include.members([idA, idB]);
    expect(result.householdResults.every((r) => r.success)).to.be.true;
  });

  it("tags each household's result with its identity so concurrent logs stay distinguishable", async function () {
    const { id } = await seedHousehold("identity");

    const runner = new MultiHouseholdMigrationRunner();
    const result = await runner.runAll();

    const own = result.householdResults.find((r) => r.householdId === id);
    expect(own).to.exist;
    expect(own.dbPath).to.include(id);
  });

  it("a failure in one household does not block the others from completing", async function () {
    const { id: idGood } = await seedHousehold("resilient-good");

    // Simulate a household whose migration will fail by tampering with an
    // already-applied migration's checksum, which MigrationRunner detects
    // and refuses to proceed past ("has been modified after being applied").
    const idBad = uniqueHouseholdId("resilient-bad");
    createdIds.push(idBad);
    const badManager = DatabaseManager.getInstanceForHousehold(idBad);
    await badManager.waitUntilReady();
    await badManager.runAsync(
      `UPDATE schema_migrations SET checksum = 'tampered-checksum' WHERE version = 1`,
    );
    // Force re-detection by clearing the cached instance and reopening from disk.
    await badManager.close();
    DatabaseManager.clearHouseholdInstance(idBad);

    const runner = new MultiHouseholdMigrationRunner();
    const result = await runner.runAll();

    const goodResult = result.householdResults.find((r) => r.householdId === idGood);
    const badResult = result.householdResults.find((r) => r.householdId === idBad);

    expect(goodResult.success).to.be.true;
    expect(badResult.success).to.be.false;
    expect(badResult.error).to.exist;
  });

  it("returns an overall summary of applied/failed households", async function () {
    await seedHousehold("summary-a");
    await seedHousehold("summary-b");

    const runner = new MultiHouseholdMigrationRunner();
    const result = await runner.runAll();

    expect(result.totalHouseholds).to.be.at.least(2);
    expect(result.successCount + result.failureCount).to.equal(result.totalHouseholds);
  });

  it("migrates more households than the open-connection cap allows", async function () {
    // runAll() opens every household in turn, so a deploy with more
    // households than DEFAULT_HOUSEHOLD_INSTANCE_CAP evicts earlier ones
    // mid-run. Each household is fully migrated before the next is opened,
    // so eviction must not cost any household its migration.
    const originalCap = DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP;
    DatabaseManager.setHouseholdInstanceCap(2);
    try {
      const seeded = [];
      for (let i = 0; i < 5; i++) {
        seeded.push((await seedHousehold(`over-cap-${i}`)).id);
      }

      const runner = new MultiHouseholdMigrationRunner();
      const result = await runner.runAll();

      const migrated = result.householdResults.filter((r) => r.success).map((r) => r.householdId);
      expect(result.failureCount, JSON.stringify(result.householdResults)).to.equal(0);
      expect(migrated).to.include.members(seeded);
    } finally {
      DatabaseManager.setHouseholdInstanceCap(originalCap);
      await DatabaseManager.settlePendingEvictions();
    }
  });

  it("ignores the reserved backups directory when listing known households", async function () {
    // getAutoBackupDirectory() puts backups at households/backups/auto/<id>,
    // and main.ts creates them on every normal shutdown. That directory is
    // NOT a household, and "backups" is a reserved id — listing it makes
    // getInstanceForHousehold throw.
    const { id } = await seedHousehold("reserved-filter");
    fs.mkdirSync(path.join(DatabaseManager.getHouseholdsRootDirectory(), "backups", "auto"), {
      recursive: true,
    });

    const ids = DatabaseManager.listKnownHouseholdIds();
    expect(ids).to.include(id);
    expect(ids).to.not.include("backups");
  });

  it("still migrates every real household when a backups directory exists", async function () {
    // Regression: runAll() resolved the instance OUTSIDE its try, so a
    // rejected id threw straight out of the loop and migrated NOTHING —
    // the exact opposite of the documented fail-isolation guarantee.
    const { id } = await seedHousehold("survives-backups");
    fs.mkdirSync(path.join(DatabaseManager.getHouseholdsRootDirectory(), "backups", "auto"), {
      recursive: true,
    });

    const result = await new MultiHouseholdMigrationRunner().runAll();

    const migrated = result.householdResults.filter((r) => r.success).map((r) => r.householdId);
    expect(migrated).to.include(id);
  });

  it("reports a rejected household id as a failed entry rather than aborting the run", async function () {
    const { id } = await seedHousehold("alongside-bad");
    // A directory matching HOUSEHOLD_ID_PATTERN but rejected by the id
    // validator (Windows reserved device name).
    fs.mkdirSync(path.join(DatabaseManager.getHouseholdsRootDirectory(), "CON"), {
      recursive: true,
    });

    const result = await new MultiHouseholdMigrationRunner().runAll();

    const migrated = result.householdResults.filter((r) => r.success).map((r) => r.householdId);
    expect(migrated).to.include(id);
  });

  it("reports migrations applied on the last open, not the total ever applied", async function () {
    // A household whose file is already current applies nothing when it is
    // opened. Reporting the cumulative total instead means the number never
    // changes between deploys and cannot confirm a new migration landed.
    //
    // The household is closed and dropped from the registry first, so runAll()
    // opens the file fresh — the shape a real deploy has, where the process
    // starts with nothing open.
    const { id, manager } = await seedHousehold("applied-count");
    await manager.waitUntilReady();
    await manager.close();
    await DatabaseManager.clearHouseholdInstance(id);

    const result = await new MultiHouseholdMigrationRunner().runAll();
    const entry = result.householdResults.find((r) => r.householdId === id);

    expect(entry.success).to.equal(true);
    // Already at the latest schema, so this open applied nothing — as opposed
    // to the 35 migrations the file has accumulated over its lifetime.
    expect(entry.migrationsApplied).to.equal(0);
  });
});
