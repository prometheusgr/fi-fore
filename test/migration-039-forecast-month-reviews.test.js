const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const V076_SCHEMA_VERSION = 38;

describe("Migration 039: per-month forecast reviews (#366)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: V076_SCHEMA_VERSION,
    });
  });

  afterEach(function () {
    db.close();
  });

  function insertForecast(id, frequency, reviewed) {
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, reviewed, reviewed_date)
       VALUES (?, 'Gym', -50, ?, '2026-01', ?, ?)`,
    ).run(id, frequency, reviewed ? 1 : 0, reviewed ? "2026-01-20 10:00:00" : null);
  }

  it("carries a reviewed one-time forecast over as a review of its target month", async function () {
    insertForecast(1, "once", true);
    insertForecast(2, "once", false);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT forecast_id, month, reviewed_date FROM forecast_reviews").all()).to.deep.equal([
      { forecast_id: 1, month: "2026-01", reviewed_date: "2026-01-20 10:00:00" },
    ]);
  });

  it("drops the never-read flag on recurring forecasts and the forecast columns", async function () {
    insertForecast(1, "monthly", true);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT COUNT(*) AS n FROM forecast_reviews").get().n).to.equal(0);
    const columns = db.prepare("PRAGMA table_info(forecasts)").all().map((c) => c.name);
    expect(columns).to.not.include.members(["reviewed", "reviewed_date"]);
  });

  it("removes a forecast's reviews when the forecast is deleted", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
    insertForecastAfter(1);
    db.prepare("INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (1, '2026-01', '2026-01')").run();

    db.prepare("DELETE FROM forecasts WHERE id = 1").run();

    expect(db.prepare("SELECT COUNT(*) AS n FROM forecast_reviews").get().n).to.equal(0);
  });

  function insertForecastAfter(id) {
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (?, 'Gym', -50, 'monthly', '2026-01')`,
    ).run(id);
  }
});
