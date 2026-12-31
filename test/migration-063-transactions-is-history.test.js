const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const HISTORY_VERSION = 63;

describe("Migration 063: transactions.is_history (#1113)", function () {
  this.timeout(30000);

  it("keeps existing rows reviewable: none of them becomes history", async function () {
    const db = new BetterSqlite3(":memory:");
    try {
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: HISTORY_VERSION - 1 });
      db.prepare("INSERT INTO transactions (date, account, description, amount, category) VALUES ('2026-01-05', 'Checking', 'Rent', -1200, 'Housing')").run();

      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: HISTORY_VERSION });

      expect(db.prepare("SELECT is_history FROM transactions").all()).to.deep.equal([{ is_history: 0 }]);
    } finally {
      db.close();
    }
  });
});
