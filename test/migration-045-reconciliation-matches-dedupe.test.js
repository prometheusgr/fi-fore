const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_DEDUPE_SCHEMA_VERSION = 44;
const DEDUPE_SCHEMA_VERSION = 45;

describe("Migration 045: one transaction keeps one match (#510)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_DEDUPE_SCHEMA_VERSION,
    });
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (1, 'Income', 2500, 'monthly', '2026-03'),
              (2, 'Income', 2500, 'monthly', '2026-03')`,
    ).run();
    db.prepare(
      `INSERT INTO transactions (id, date, account, description, amount, category)
       VALUES (10, '2026-03-15', 'Checking', 'ACME paycheck', 2500, 'Income')`,
    ).run();
  });

  afterEach(function () {
    db.close();
  });

  function insertMatch(forecastItemId) {
    db.prepare(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month)
       VALUES (?, 10, 'manual', '2026-03')`,
    ).run(forecastItemId);
  }

  it("keeps the newest match and drops the others", async function () {
    insertMatch(1);
    insertMatch(2);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: DEDUPE_SCHEMA_VERSION,
    });

    const matches = db
      .prepare(
        "SELECT forecast_item_id, transaction_id FROM reconciliation_matches ORDER BY id",
      )
      .all();
    expect(matches).to.deep.equal([
      { forecast_item_id: 2, transaction_id: 10 },
    ]);
  });

  it("leaves a transaction with one match alone", async function () {
    insertMatch(1);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: DEDUPE_SCHEMA_VERSION,
    });

    const matches = db
      .prepare("SELECT forecast_item_id FROM reconciliation_matches")
      .all();
    expect(matches).to.deep.equal([{ forecast_item_id: 1 }]);
  });
});
