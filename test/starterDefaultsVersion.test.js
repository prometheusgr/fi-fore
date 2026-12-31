/**
 * Issue #931: a household records the starter defaults version it was seeded
 * at (user_preferences.starter_defaults_version); no row reads as version 1.
 */
const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");
const BetterSqlite3 = require("better-sqlite3");

const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { HouseholdRegistry } = require("../dist/database/HouseholdRegistry");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { PathUtils } = require("../dist/utils/pathUtils");
const { seedStarterCategories } = require("../dist/database/starterCategories");
const { UserPreferenceService } = require("../dist/services/UserPreferenceService");
const { STARTER_DEFAULTS_VERSION } = require("../dist/services/defaultCategoryBuckets");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const VERSION_ROW = "SELECT preference_value AS v FROM user_preferences WHERE preference_key = 'starter_defaults_version'";

const removeDb = (dbPath) => {
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
  }
};

async function migratedRawDb(name) {
  const dbPath = getTestDatabasePath(name);
  const db = new BetterSqlite3(dbPath);
  db.pragma("foreign_keys = ON");
  await new MigrationRunner(db, PathUtils.getMigrationsPath(), true).runMigrations();
  return { db, dbPath };
}

describe("Starter defaults version (#931)", () => {
  it("is the current version on a new desktop household", async () => {
    const dbPath = getTestDatabasePath("starter-version-new");
    const manager = DatabaseManager.getTestInstance(dbPath);
    try {
      const row = await manager.getAsync(VERSION_ROW);
      expect(row.v).to.equal(String(STARTER_DEFAULTS_VERSION));
      expect(STARTER_DEFAULTS_VERSION).to.equal(2);
    } finally {
      await manager.close();
      DatabaseManager.clearTestInstance(dbPath);
      removeDb(dbPath);
    }
  });

  describe("provisionHouseholdDatabase()", () => {
    let dataRoot;
    let previousTestDbPath;

    beforeEach(() => {
      previousTestDbPath = process.env.TEST_DB_PATH;
      dataRoot = path.join(
        process.cwd(),
        "test",
        "data",
        `starter-version-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
      );
      fs.mkdirSync(dataRoot, { recursive: true });
      process.env.TEST_DB_PATH = path.join(dataRoot, "transactions.sqlite");
    });

    afterEach(async () => {
      await DatabaseManager.closeAll();
      if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
      else process.env.TEST_DB_PATH = previousTestDbPath;
      fs.rmSync(dataRoot, { recursive: true, force: true });
    });

    it("gives a new household the current version", async () => {
      const registry = HouseholdRegistry.openForTesting();
      const household = registry.createHousehold({ name: "Fresh" });
      await registry.provisionHouseholdDatabase(household.id);
      registry.close();

      const manager = DatabaseManager.getInstanceForHousehold(household.id);
      const row = await manager.getAsync(VERSION_ROW);
      expect(row.v).to.equal("2");
    });
  });

  describe("reading it", () => {
    let dbManager;
    let service;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("starter-version-read"));
      await dbManager.waitUntilReady();
      service = new UserPreferenceService(createTestServices(dbManager).userPreferenceRepo);
    });

    after(async () => {
      await dbManager.close();
    });

    it("returns 1 when the household has no row", async () => {
      await dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = 'starter_defaults_version'");
      expect(await service.getStarterDefaultsVersion()).to.equal(1);
    });

    it("returns the stored version", async () => {
      await service.setPreference("starter_defaults_version", "2");
      expect(await service.getStarterDefaultsVersion()).to.equal(2);
    });
  });

  it("is not written by opening an existing database", async () => {
    const { db, dbPath } = await migratedRawDb("starter-version-existing");
    db.close();
    const manager = DatabaseManager.getTestInstance(dbPath);
    try {
      expect(await manager.getAsync(VERSION_ROW)).to.not.exist;
    } finally {
      await manager.close();
      DatabaseManager.clearTestInstance(dbPath);
      removeDb(dbPath);
    }
  });

  it("is not left behind when seeding fails", async () => {
    const { db, dbPath } = await migratedRawDb("starter-version-failed");
    try {
      db.exec("ALTER TABLE category_rule_mappings RENAME TO category_rule_mappings_gone");

      expect(() => seedStarterCategories(db)).to.throw();

      expect(db.prepare(VERSION_ROW).get()).to.not.exist;
    } finally {
      db.close();
      removeDb(dbPath);
    }
  });
});
