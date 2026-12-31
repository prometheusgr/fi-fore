const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_CASCADE_SCHEMA_VERSION = 42;
const CASCADE_SCHEMA_VERSION = 43;

describe("Migration 043: a transaction's matches go with it (#412)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_CASCADE_SCHEMA_VERSION,
    });
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (1, 'Gym', -50, 'monthly', '2026-01')`,
    ).run();
  });

  afterEach(function () {
    db.close();
  });

  function insertTransaction(id) {
    db.prepare(
      `INSERT INTO transactions (id, date, account, description, amount, category)
       VALUES (?, '2026-01-05', 'Checking', 'Gym', -50, 'Gym')`,
    ).run(id);
  }

  function insertMatch(transactionId) {
    db.prepare(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month)
       VALUES (1, ?, 'manual', '2026-01')`,
    ).run(transactionId);
  }

  function matches() {
    return db
      .prepare("SELECT forecast_item_id, transaction_id, match_type, forecast_month FROM reconciliation_matches ORDER BY id")
      .all();
  }

  it("drops existing orphan matches and keeps the rest", async function () {
    insertTransaction(10);
    insertMatch(10);
    insertMatch(20);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: CASCADE_SCHEMA_VERSION });

    expect(matches()).to.deep.equal([
      { forecast_item_id: 1, transaction_id: 10, match_type: "manual", forecast_month: "2026-01" },
    ]);
  });

  it("a new transaction that reuses a deleted transaction's id is not matched", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: CASCADE_SCHEMA_VERSION });
    insertTransaction(10);
    insertMatch(10);

    db.prepare("DELETE FROM transactions WHERE id = 10").run();
    insertTransaction(10);

    expect(matches()).to.deep.equal([]);
  });

  it("still deletes a forecast's matches with the forecast", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: CASCADE_SCHEMA_VERSION });
    insertTransaction(10);
    insertMatch(10);

    db.prepare("DELETE FROM forecasts WHERE id = 1").run();

    expect(matches()).to.deep.equal([]);
  });
});
