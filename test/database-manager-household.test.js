/**
 * DatabaseManager — per-household instance factory tests (Issue #96)
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");

function uniqueHouseholdId(label) {
  return `hh-${label}-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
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

describe("DatabaseManager.getInstanceForHousehold", function () {
  this.timeout(20000);

  const opened = [];
  let originalTestDbPath;

  before(function () {
    // getInstanceForHousehold roots household directories next to whatever
    // TEST_DB_PATH resolves to, exactly like the singleton path — this
    // pointer must exist for the whole suite so no household ever gets
    // written under the real project/production data directory.
    originalTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(TEST_DIR, `household-suite-${Date.now()}.sqlite`);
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
      DatabaseManager.clearHouseholdInstance(householdId);

      await rmDirWithRetry(path.dirname(manager.getDatabasePath()));
    }
  });

  it("resolves a household id to its own dedicated database file", async function () {
    const householdId = uniqueHouseholdId("resolve");
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager, householdId });

    await manager.waitUntilReady();

    const dbPath = manager.getDatabasePath();
    expect(fs.existsSync(dbPath)).to.be.true;
    expect(dbPath).to.include(householdId);
  });

  it("resolves household directories under the effective TEST_DB_PATH root, never the production data directory", async function () {
    const householdId = uniqueHouseholdId("no-prod-leak");
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager, householdId });

    const dbPath = manager.getDatabasePath();
    const productionDataDir = path.join(process.cwd(), "data");

    expect(dbPath.startsWith(TEST_DIR)).to.be.true;
    expect(dbPath.startsWith(productionDataDir)).to.be.false;
  });

  it("returns the same instance for repeated calls with the same household id", function () {
    const householdId = uniqueHouseholdId("same");
    const first = DatabaseManager.getInstanceForHousehold(householdId);
    const second = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager: first, householdId });

    expect(first).to.equal(second);
  });

  it("gives two different households two different database files", async function () {
    const idA = uniqueHouseholdId("a");
    const idB = uniqueHouseholdId("b");
    const managerA = DatabaseManager.getInstanceForHousehold(idA);
    const managerB = DatabaseManager.getInstanceForHousehold(idB);
    opened.push({ manager: managerA, householdId: idA });
    opened.push({ manager: managerB, householdId: idB });

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    expect(managerA.getDatabasePath()).to.not.equal(managerB.getDatabasePath());
  });

  it("keeps data isolated between two concurrently open households", async function () {
    const idA = uniqueHouseholdId("iso-a");
    const idB = uniqueHouseholdId("iso-b");
    const managerA = DatabaseManager.getInstanceForHousehold(idA);
    const managerB = DatabaseManager.getInstanceForHousehold(idB);
    opened.push({ manager: managerA, householdId: idA });
    opened.push({ manager: managerB, householdId: idB });

    await managerA.waitUntilReady();
    await managerB.waitUntilReady();

    await managerA.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["Household A Account", "cash"],
    );
    await managerB.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["Household B Account", "cash"],
    );

    const rowsA = await managerA.allAsync("SELECT name FROM accounts");
    const rowsB = await managerB.allAsync("SELECT name FROM accounts");

    expect(rowsA.map((r) => r.name)).to.deep.equal(["Household A Account"]);
    expect(rowsB.map((r) => r.name)).to.deep.equal(["Household B Account"]);
  });

  it("runs migrations for a household instance just like the singleton path", async function () {
    const householdId = uniqueHouseholdId("migrate");
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager, householdId });

    await manager.waitUntilReady();

    const runner = await manager.getMigrationRunner();
    const status = await runner.getStatus();
    expect(status.currentVersion).to.be.greaterThan(0);
    expect(status.pendingMigrations).to.equal(0);
  });

  it("does not affect the desktop singleton returned by getInstance", async function () {
    const singletonTestPath = path.join(TEST_DIR, `singleton-guard-${Date.now()}.sqlite`);
    const savedTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = singletonTestPath;
    let householdId;
    let householdManager;
    try {
      const singleton = DatabaseManager.getInstance();
      householdId = uniqueHouseholdId("no-collide");
      householdManager = DatabaseManager.getInstanceForHousehold(householdId);

      expect(householdManager).to.not.equal(singleton);
      expect(householdManager.getDatabasePath()).to.not.equal(singleton.getDatabasePath());
    } finally {
      if (householdManager) {
        try {
          await householdManager.close();
        } catch (_) { /* ignore cleanup errors */ }
        DatabaseManager.clearHouseholdInstance(householdId);
        await rmDirWithRetry(path.dirname(householdManager.getDatabasePath()));
      }
      DatabaseManager.resetInstance();
      process.env.TEST_DB_PATH = savedTestDbPath;
      try {
        fs.unlinkSync(singletonTestPath);
      } catch (_) { /* ignore cleanup errors */ }
    }
  });

  it("rejects a household id containing path traversal segments", function () {
    expect(() => DatabaseManager.getInstanceForHousehold("../escape")).to.throw();
  });

  it("rejects an empty household id", function () {
    expect(() => DatabaseManager.getInstanceForHousehold("")).to.throw();
  });

  it("rejects undefined instead of leaking a raw path.join TypeError", function () {
    expect(() => DatabaseManager.getInstanceForHousehold(undefined)).to.throw(/invalid household id/i);
  });

  it("rejects null instead of leaking a raw path.join TypeError", function () {
    expect(() => DatabaseManager.getInstanceForHousehold(null)).to.throw(/invalid household id/i);
  });

  it("rejects Windows-reserved device names", function () {
    expect(() => DatabaseManager.getInstanceForHousehold("CON")).to.throw(/invalid household id/i);
    expect(() => DatabaseManager.getInstanceForHousehold("com1")).to.throw(/invalid household id/i);
    expect(() => DatabaseManager.getInstanceForHousehold("NUL")).to.throw(/invalid household id/i);
  });

  it("rejects a household id at exactly the maximum length boundary + 1", function () {
    const tooLong = "a".repeat(101); // HOUSEHOLD_ID_MAX_LENGTH is 100
    expect(() => DatabaseManager.getInstanceForHousehold(tooLong)).to.throw(/invalid household id/i);
  });

  it("accepts a household id at exactly the maximum length", async function () {
    const atLimit = "a".repeat(100);
    const manager = DatabaseManager.getInstanceForHousehold(atLimit);
    opened.push({ manager, householdId: atLimit });
    await manager.waitUntilReady();
    expect(manager.getDatabasePath()).to.include(atLimit);
  });

  it("treats differently-cased household ids as the SAME household (case-insensitive keying)", async function () {
    const base = uniqueHouseholdId("case");
    const lower = base.toLowerCase();
    const upper = base.toUpperCase();

    const managerLower = DatabaseManager.getInstanceForHousehold(lower);
    opened.push({ manager: managerLower, householdId: lower });
    await managerLower.waitUntilReady();

    const managerUpper = DatabaseManager.getInstanceForHousehold(upper);

    expect(managerUpper).to.equal(managerLower);
    expect(managerUpper.getDatabasePath()).to.equal(managerLower.getDatabasePath());
  });

  it("closes the connection before removing it from the registry", async function () {
    const householdId = uniqueHouseholdId("close-before-clear");
    const manager = DatabaseManager.getInstanceForHousehold(householdId);
    await manager.waitUntilReady();

    await manager.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
      ["Pre-clear Account", "cash"],
    );

    DatabaseManager.clearHouseholdInstance(householdId);

    // Reopening must work cleanly — proves the prior connection was actually
    // closed rather than leaked as a second live handle on the same file.
    const reopened = DatabaseManager.getInstanceForHousehold(householdId);
    opened.push({ manager: reopened, householdId });
    await reopened.waitUntilReady();

    const rows = await reopened.allAsync("SELECT name FROM accounts");
    expect(rows.map((r) => r.name)).to.deep.equal(["Pre-clear Account"]);
  });
});
