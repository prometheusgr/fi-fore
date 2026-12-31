/**
 * Issue #821: starter seeding is all-or-nothing and a failed first open is
 * retried; the onboarding-complete rule fires on a transaction write only.
 */

const { expect } = require("chai");
const fs = require("node:fs");
const BetterSqlite3 = require("better-sqlite3");

const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { PathUtils } = require("../dist/utils/pathUtils");
const starterCategories = require("../dist/database/starterCategories");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const removeDb = (dbPath) => {
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
  }
};

describe("Atomic starter seeding (#821)", () => {
  it("leaves no categories behind when a later seeding step fails", async () => {
    const dbPath = getTestDatabasePath("seed-atomic-raw");
    const db = new BetterSqlite3(dbPath);
    try {
      db.pragma("foreign_keys = ON");
      await new MigrationRunner(db, PathUtils.getMigrationsPath(), true).runMigrations();
      db.exec("ALTER TABLE category_rule_mappings RENAME TO category_rule_mappings_gone");
      const before = db.prepare("SELECT COUNT(*) AS n FROM categories").get().n;

      let failure = null;
      try {
        await starterCategories.seedStarterCategories(db);
      } catch (error) {
        failure = error;
      }

      expect(failure, "seeding should report the failure").to.not.equal(null);
      expect(db.prepare("SELECT COUNT(*) AS n FROM categories").get().n).to.equal(before);
    } finally {
      db.close();
      removeDb(dbPath);
    }
  });

  describe("a brand-new household whose seeding fails", () => {
    const realSeed = starterCategories.seedStarterCategories;
    afterEach(() => {
      starterCategories.seedStarterCategories = realSeed;
    });

    it("reports the failure and is seeded on the next open", async () => {
      const dbPath = getTestDatabasePath("seed-retry");
      starterCategories.seedStarterCategories = () => {
        throw new Error("seeding blew up");
      };
      let failure = null;
      try {
        await DatabaseManager.getTestInstance(dbPath).waitUntilReady();
      } catch (error) {
        failure = error;
      }
      expect(failure && failure.message).to.equal("seeding blew up");
      expect(fs.existsSync(dbPath), "half-built file must not stay").to.equal(false);

      starterCategories.seedStarterCategories = realSeed;
      DatabaseManager.clearTestInstance(dbPath);
      const retry = DatabaseManager.getTestInstance(dbPath);
      try {
        const row = await retry.getAsync(
          "SELECT COUNT(*) AS n FROM categories WHERE name = 'Paycheck'",
        );
        expect(Number(row.n)).to.equal(1);
      } finally {
        await retry.close();
        DatabaseManager.clearTestInstance(dbPath);
        removeDb(dbPath);
      }
    });
  });
});

describe("Onboarding completes on a transaction write only (#821)", () => {
  let dbManager;
  let dbPath;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("onboarding-scope");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
  });

  afterEach(async () => {
    await dbManager.close();
    DatabaseManager.clearTestInstance(dbPath);
    removeDb(dbPath);
  });

  const onboarding = async () =>
    (
      await dbManager.getAsync(
        "SELECT preference_value AS v FROM user_preferences WHERE preference_key = 'onboarding_completed'",
      )
    ).v;

  it("a write to an unrelated table does no onboarding work", async () => {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount) VALUES ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -4)",
    );
    await dbManager.runAsync(
      "UPDATE user_preferences SET preference_value = 'false' WHERE preference_key = 'onboarding_completed'",
    );

    await dbManager.runAsync("INSERT INTO categories (name) VALUES ('Unrelated')");

    expect(await onboarding()).to.equal("false");
  });

  it("a transaction insert completes onboarding, and a rollback takes it back", async () => {
    await dbManager
      .executeTransaction(async (db) => {
        await db.runAsync(
          "INSERT INTO transactions (date, account_id, description, amount) VALUES ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -4)",
        );
        throw new Error("abort");
      })
      .catch(() => {});
    expect(await onboarding()).to.equal("false");

    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount) VALUES ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -4)",
    );
    expect(await onboarding()).to.equal("true");
  });
});
