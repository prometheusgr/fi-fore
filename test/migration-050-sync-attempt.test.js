const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_ATTEMPT_SCHEMA_VERSION = 49;

describe("Migration 050: remember when a sync last ran (#743)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PRE_ATTEMPT_SCHEMA_VERSION });
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
  });

  afterEach(function () {
    db.close();
  });

  function columns(table) {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  }

  it("adds last_attempted_at to bank_live_connections, keeping last_synced_at", function () {
    const names = columns("bank_live_connections");
    expect(names).to.include("last_attempted_at");
    expect(names).to.include("last_synced_at");
  });

  it("leaves it NULL for links that already existed", function () {
    const row = db.prepare("SELECT last_attempted_at FROM bank_live_connections LIMIT 1").get();
    expect(row).to.equal(undefined);
    expect(columns("bank_live_connections")).to.include("last_attempted_at");
  });
});
