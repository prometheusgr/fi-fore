const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const VERSION = 107;

describe("Migration 107: owned_assets.address (#2693)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION - 1 });
    db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('home', 'Home', 400000, '2026-11')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves what was saved before with no address", function () {
    expect(db.prepare("SELECT address FROM owned_assets").get()).to.deep.equal({ address: null });
  });

  it("keeps an address as typed", function () {
    db.prepare("UPDATE owned_assets SET address = '12 Elm St #4, Austin TX'").run();
    expect(db.prepare("SELECT address FROM owned_assets").get().address).to.equal("12 Elm St #4, Austin TX");
  });
});
