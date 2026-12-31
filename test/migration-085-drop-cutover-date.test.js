const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const DROP_VERSION = 85;

describe("Migration 085: no saved cutover date; the sync works out where bank history starts (#2173)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: DROP_VERSION - 1 });
  });

  afterEach(function () {
    db.close();
  });

  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: DROP_VERSION });
  const columns = () => db.prepare("PRAGMA table_info(bank_live_connections)").all().map((c) => c.name);

  it("drops the column and keeps every link with its sync state", async function () {
    const accountId = Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run().lastInsertRowid);
    db.prepare(
      `INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at, cutover_date, history_backfilled_to)
       VALUES (?, 'simplefin', 'ACT-1', 'connected', '2026-10-18 09:00:00', '2026-09-15', '2026-04-23')`,
    ).run(accountId);

    await migrate();

    expect(columns()).not.to.include("cutover_date");
    expect(db.prepare("SELECT account_id, external_account_id, sync_status, last_synced_at, history_backfilled_to FROM bank_live_connections").all()).to.deep.equal([
      { account_id: accountId, external_account_id: "ACT-1", sync_status: "connected", last_synced_at: "2026-10-18 09:00:00", history_backfilled_to: "2026-04-23" },
    ]);
  });
});
