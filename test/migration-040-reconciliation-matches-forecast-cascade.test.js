const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_CASCADE_SCHEMA_VERSION = 39;
const CASCADE_SCHEMA_VERSION = 40;

describe("Migration 040: a forecast's matches go with it (#373)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_CASCADE_SCHEMA_VERSION,
    });
  });

  afterEach(function () {
    db.close();
  });

  function insertForecast(id) {
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (?, 'Gym', -50, 'monthly', '2026-01')`,
    ).run(id);
  }

  function insertMatch(forecastId, transactionId) {
    db.prepare(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month)
       VALUES (?, ?, 'manual', '2026-01')`,
    ).run(forecastId, transactionId);
  }

  function matches() {
    return db
      .prepare("SELECT forecast_item_id, transaction_id, match_type, forecast_month FROM reconciliation_matches ORDER BY id")
      .all();
  }

  it("drops existing orphan matches and keeps the rest", async function () {
    insertForecast(1);
    insertMatch(1, 10);
    insertMatch(2, 20);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: CASCADE_SCHEMA_VERSION });

    expect(matches()).to.deep.equal([
      { forecast_item_id: 1, transaction_id: 10, match_type: "manual", forecast_month: "2026-01" },
    ]);
  });

  it("a new forecast that reuses a deleted forecast's id has no match", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: CASCADE_SCHEMA_VERSION });
    insertForecast(1);
    insertMatch(1, 10);

    db.prepare("DELETE FROM forecasts WHERE id = 1").run();
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO forecasts (category, amount, frequency, target_month) VALUES ('Rent', -900, 'monthly', '2026-01')`)
      .run();

    expect(Number(lastInsertRowid)).to.equal(1);
    expect(matches()).to.deep.equal([]);
  });
});
