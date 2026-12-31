const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const ROUTE_VERSION = 90;

describe("Migration 090: accounts.last_import_route (#2397)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: ROUTE_VERSION - 1 });
    db.prepare("INSERT INTO accounts (name, account_type, last_imported_at) VALUES ('Checking', 'cash', '2026-12-01 09:00:00')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: ROUTE_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves accounts imported before it with no recorded route", function () {
    expect(db.prepare("SELECT last_import_route FROM accounts").get()).to.deep.equal({ last_import_route: null });
  });

  it("takes the bank browser and an uploaded file as routes", function () {
    const update = db.prepare("UPDATE accounts SET last_import_route = ?");
    update.run("bank-browser");
    update.run("upload");
    expect(db.prepare("SELECT last_import_route FROM accounts").get().last_import_route).to.equal("upload");
  });

  it("refuses any other route", function () {
    expect(() => db.prepare("UPDATE accounts SET last_import_route = 'email'").run()).to.throw(/CHECK constraint/);
  });
});
