/**
 * DatabaseManager — namespaced auto-backup directories per household (Issue #98)
 *
 * getAutoBackupDirectory() resolves relative to the database file's parent
 * directory, which collides if two households' SQLite files ever live as
 * siblings in the same folder (e.g. data/households/<id>/transactions.sqlite).
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");

function uniqueHouseholdId(label) {
  return `hh-backup-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
}

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `backup-ns-${label}-${Date.now()}-${process.pid}.sqlite`);
}

/**
 * SQLite file handles can linger briefly after close() on Windows. Best-effort
 * cleanup: retry, then warn and move on rather than failing the suite over
 * disk hygiene for a gitignored test artifact. Without this the suite leaves a
 * new test/data/households/<id>/ directory behind on every run, and
 * clean:test-dbs does not match those names.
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

describe("DatabaseManager auto-backup directory namespacing", function () {
  this.timeout(20000);

  const opened = [];
  const householdDirsToClean = [];
  let originalTestDbPath;

  before(function () {
    // Household paths resolve relative to the effective TEST_DB_PATH root and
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
    while (opened.length) {
      const { manager, householdId } = opened.pop();
      try {
        await manager.close();
      } catch (_) { /* ignore cleanup errors */ }
      if (householdId) {
        try {
          await DatabaseManager.clearHouseholdInstance(householdId);
        } catch (_) { /* ignore cleanup errors */ }
      }
    }
    DatabaseManager.resetInstance();
    while (householdDirsToClean.length) {
      await rmDirWithRetry(householdDirsToClean.pop());
    }
  });

  /** Opens a household and remembers its directory so afterEach can remove it. */
  function openHousehold(householdId) {
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager, householdId });
    householdDirsToClean.push(path.dirname(manager.getDatabasePath()));
    return manager;
  }

  it("gives two households living as siblings two different auto-backup directories", async function () {
    const idA = uniqueHouseholdId("a");
    const idB = uniqueHouseholdId("b");
    const managerA = openHousehold(idA);
    const managerB = openHousehold(idB);

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    const dirA = managerA.getAutoBackupDirectory();
    const dirB = managerB.getAutoBackupDirectory();

    expect(dirA).to.not.equal(dirB);
    expect(dirA).to.include(idA);
    expect(dirB).to.include(idB);
  });

  it("creating an automatic backup for one household never lands in another household's directory", async function () {
    const idA = uniqueHouseholdId("iso-a");
    const idB = uniqueHouseholdId("iso-b");
    const managerA = openHousehold(idA);
    const managerB = openHousehold(idB);

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    const resultA = await managerA.createAutomaticBackup();
    expect(resultA.created).to.be.true;

    const dirB = managerB.getAutoBackupDirectory();
    const backupsInB = fs.existsSync(dirB) ? fs.readdirSync(dirB) : [];
    expect(backupsInB).to.have.lengthOf(0);

    const dirA = managerA.getAutoBackupDirectory();
    const backupsInA = fs.readdirSync(dirA).filter((f) => f.endsWith(".sqlite"));
    expect(backupsInA.length).to.be.greaterThan(0);
  });

  it("keeps existing single-household/desktop backup behavior unchanged", async function () {
    // Restore the suite-level value rather than deleting it: a bare delete
    // leaks into every later test, which then throws on household paths.
    const savedTestDbPath = process.env.TEST_DB_PATH;
    const desktopPath = testDbPath("desktop");
    process.env.TEST_DB_PATH = desktopPath;
    // Reset FIRST: getInstance() returns any singleton an earlier spec file in
    // this --parallel worker already built, ignoring the TEST_DB_PATH just set.
    // Without this the assertion derives its expectation from whatever
    // instance it got and passes no matter what getAutoBackupDirectory() does.
    DatabaseManager.resetInstance();
    try {
      const singleton = DatabaseManager.getInstance();
      opened.push({ manager: singleton });
      expect(singleton.getDatabasePath()).to.equal(desktopPath);
      await singleton.waitUntilReady();

      const dataDir = path.dirname(singleton.getDatabasePath());
      const expectedDir = path.resolve(dataDir, "..", "backups", "auto");
      expect(singleton.getAutoBackupDirectory()).to.equal(expectedDir);
    } finally {
      process.env.TEST_DB_PATH = savedTestDbPath;
    }
  });

  it("gives two differently-cased ids for the SAME household one shared backup directory", async function () {
    // The registry keys case-insensitively, so the backup directory must use
    // the same normalized key — otherwise one household would scatter its
    // backups across two directories depending on how its id was spelled.
    const base = uniqueHouseholdId("case");
    const lower = base.toLowerCase();
    const upper = base.toUpperCase();

    const managerLower = openHousehold(lower);
    const managerUpper = DatabaseManager.getInstanceForHousehold(upper);

    expect(managerUpper).to.equal(managerLower);
    expect(managerUpper.getAutoBackupDirectory()).to.equal(managerLower.getAutoBackupDirectory());
    expect(managerLower.getAutoBackupDirectory()).to.include(lower);
  });

  it("rejects household ids that would collide with the shared backup directory tree", function () {
    // data/households/backups/ is the parent of EVERY household's backup
    // directory. A household literally named "backups" would have its live
    // data directory sit at that same path, so every other household's
    // backups would land inside this one household's data folder — and a
    // future recursive "delete household" would take them all with it.
    expect(() => DatabaseManager.getInstanceForHousehold("backups")).to.throw(/invalid household id/i);
    expect(() => DatabaseManager.getInstanceForHousehold("BACKUPS")).to.throw(/invalid household id/i);
    expect(() => DatabaseManager.getInstanceForHousehold("auto")).to.throw(/invalid household id/i);
  });
});
