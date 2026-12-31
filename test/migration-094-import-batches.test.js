const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const BATCH_VERSION = 94;

describe("Migration 094: import batches (#1114)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: BATCH_VERSION - 1 });
    db.prepare("INSERT INTO transactions (id, date, description, amount, category) VALUES (1, '2026-01-02', 'Before', -5, 'Misc')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: BATCH_VERSION });
    db.pragma("foreign_keys = ON");
  });

  afterEach(function () {
    db.close();
  });

  it("gives rows imported before it no batch", function () {
    expect(db.prepare("SELECT COUNT(*) AS n FROM import_batch_rows").get().n).to.equal(0);
  });

  it("drops a row's batch copy when the row is deleted", function () {
    const { id } = db.prepare("INSERT INTO import_batches DEFAULT VALUES RETURNING id").get();
    db.prepare("INSERT INTO import_batch_rows (transaction_id, batch_id, date, description, amount, category) VALUES (1, ?, '2026-01-02', 'Before', -5, 'Misc')").run(id);

    db.prepare("DELETE FROM transactions WHERE id = 1").run();

    expect(db.prepare("SELECT COUNT(*) AS n FROM import_batch_rows").get().n).to.equal(0);
  });
});
