const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const IMPORT_SETTINGS_VERSION = 104;

describe("Migration 104: accounts.auto_reconcile and default_category_id (#2686)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: IMPORT_SETTINGS_VERSION - 1 });
    db.prepare("INSERT INTO accounts (name, account_type) VALUES ('401k', 'investment')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: IMPORT_SETTINGS_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves an account made before it reviewed by hand, with no default category", function () {
    expect(db.prepare("SELECT auto_reconcile, default_category_id FROM accounts").get()).to.deep.equal({
      auto_reconcile: 0,
      default_category_id: null,
    });
  });

  it("refuses an auto-reconcile value other than 0 or 1", function () {
    expect(() => db.prepare("UPDATE accounts SET auto_reconcile = 2").run()).to.throw(/CHECK constraint/);
  });

  it("drops the default when its category is deleted", function () {
    const { lastInsertRowid } = db.prepare("INSERT INTO categories (name) VALUES ('Retirement Contributions')").run();
    db.prepare("UPDATE accounts SET default_category_id = ?").run(lastInsertRowid);
    db.prepare("DELETE FROM categories WHERE id = ?").run(lastInsertRowid);
    expect(db.prepare("SELECT default_category_id FROM accounts").get().default_category_id).to.equal(null);
  });
});
