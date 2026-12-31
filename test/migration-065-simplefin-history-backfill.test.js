const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const BACKFILL_VERSION = 65;

describe("Migration 065: SimpleFIN history backfill state (#1146)", function () {
  this.timeout(30000);

  it("starts every existing link with history still to fetch", async function () {
    const db = new BetterSqlite3(":memory:");
    try {
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: BACKFILL_VERSION - 1 });
      db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run();
      db.prepare("INSERT INTO bank_live_connections (account_id, provider, external_account_id) VALUES (1, 'simplefin', 'ACT-1')").run();

      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: BACKFILL_VERSION });

      expect(
        db.prepare("SELECT history_backfilled_to, history_empty_windows, history_complete FROM bank_live_connections").all(),
      ).to.deep.equal([{ history_backfilled_to: null, history_empty_windows: 0, history_complete: 0 }]);
    } finally {
      db.close();
    }
  });
});
