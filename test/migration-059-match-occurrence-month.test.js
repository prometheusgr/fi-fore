const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 58;
const OCCURRENCE_VERSION = 59;

describe("Migration 059: matches record the occurrence month (#447)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_VERSION,
    });
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (1, 'Rent', -900, 'monthly', '2026-01')`,
    ).run();
    db.prepare(
      `INSERT INTO transactions (id, date, account, description, amount, category)
       VALUES (10, '2026-03-02', 'Checking', 'Landlord', -900, 'Rent'),
              (11, '2026-04-02', 'Checking', 'Landlord', -900, 'Rent')`,
    ).run();
    db.prepare(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month)
       VALUES (1, 10, 'manual', '2026-03'), (1, 11, 'manual', NULL)`,
    ).run();
  });

  afterEach(function () {
    db.close();
  });

  it("maps existing matches to the forecast's own month occurrence", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: OCCURRENCE_VERSION,
    });

    const rows = db
      .prepare(
        "SELECT transaction_id, forecast_month, occurrence_month FROM reconciliation_matches ORDER BY transaction_id",
      )
      .all();
    expect(rows).to.deep.equal([
      { transaction_id: 10, forecast_month: "2026-03", occurrence_month: "2026-03" },
      { transaction_id: 11, forecast_month: null, occurrence_month: "2026-04" },
    ]);
  });
});
