const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 61;
const OCCURRENCE_VERSION = 62;

describe("Migration 062: reviews record the occurrence month (#1004)", function () {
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
      `INSERT INTO forecast_reviews (forecast_id, month, reviewed_date)
       VALUES (1, '2026-03', '2026-03-05 10:00:00')`,
    ).run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: OCCURRENCE_VERSION,
    });
  });

  afterEach(function () {
    db.close();
  });

  it("maps an existing review to the month's own occurrence", function () {
    const rows = db
      .prepare("SELECT forecast_id, month, occurrence_month, reviewed_date FROM forecast_reviews")
      .all();

    expect(rows).to.deep.equal([
      { forecast_id: 1, month: "2026-03", occurrence_month: "2026-03", reviewed_date: "2026-03-05 10:00:00" },
    ]);
  });

  it("keeps a delayed-in occurrence's review apart from the month's own", function () {
    db.prepare(
      `INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (1, '2026-03', '2026-02')`,
    ).run();

    expect(() =>
      db.prepare(
        `INSERT INTO forecast_reviews (forecast_id, month, occurrence_month) VALUES (1, '2026-03', '2026-03')`,
      ).run(),
    ).to.throw(/UNIQUE/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM forecast_reviews").get().n).to.equal(2);
  });

  it("drops reviews with their forecast", function () {
    db.prepare("DELETE FROM forecasts WHERE id = 1").run();

    expect(db.prepare("SELECT COUNT(*) AS n FROM forecast_reviews").get().n).to.equal(0);
  });
});
