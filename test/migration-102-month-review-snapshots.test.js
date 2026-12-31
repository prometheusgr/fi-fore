const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const SNAPSHOT_VERSION = 102;

describe("Migration 102: month_review_snapshots (#2633)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: SNAPSHOT_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("keeps one row a month, stamped when it is written", function () {
    db.prepare("INSERT INTO month_review_snapshots (month, snapshot) VALUES ('2026-11', '{}')").run();
    const row = db.prepare("SELECT * FROM month_review_snapshots").get();
    expect(row).to.include({ month: "2026-11", snapshot: "{}", previous: null, previous_taken_at: null });
    expect(row.taken_at).to.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(() => db.prepare("INSERT INTO month_review_snapshots (month, snapshot) VALUES ('2026-11', '{}')").run()).to.throw(/UNIQUE/);
  });

  it("refuses a month that isn't YYYY-MM", function () {
    expect(() => db.prepare("INSERT INTO month_review_snapshots (month, snapshot) VALUES ('2026-11-01', '{}')").run()).to.throw(/CHECK constraint/);
  });
});
