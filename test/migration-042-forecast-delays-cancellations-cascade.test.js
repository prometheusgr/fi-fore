const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_CASCADE_SCHEMA_VERSION = 41;

describe("Migration 042: a forecast's delays and cancellations go with it (#448)", function () {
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

  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

  function insertForecast(id) {
    db.prepare(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (?, 'Gym', -50, 'monthly', '2026-01')`,
    ).run(id);
  }

  function insertDelay(forecastId) {
    db.prepare(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month, reason)
       VALUES (?, '2026-02', '2026-03', 'late')`,
    ).run(forecastId);
  }

  function insertCancellation(forecastId) {
    db.prepare(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent, reason)
       VALUES (?, '2026-04', 1, 'ended')`,
    ).run(forecastId);
  }

  const delays = () =>
    db.prepare("SELECT forecast_id, from_month, to_month, reason FROM forecast_delays ORDER BY id").all();
  const cancellations = () =>
    db
      .prepare("SELECT forecast_id, cancelled_month, is_permanent, reason FROM forecast_cancellations ORDER BY id")
      .all();

  it("drops existing orphan delays and cancellations and keeps the rest", async function () {
    insertForecast(1);
    insertDelay(1);
    insertDelay(2);
    insertCancellation(1);
    insertCancellation(2);

    await migrate();

    expect(delays()).to.deep.equal([
      { forecast_id: 1, from_month: "2026-02", to_month: "2026-03", reason: "late" },
    ]);
    expect(cancellations()).to.deep.equal([
      { forecast_id: 1, cancelled_month: "2026-04", is_permanent: 1, reason: "ended" },
    ]);
  });

  it("a new forecast that reuses a deleted forecast's id is not delayed or cancelled", async function () {
    await migrate();
    insertForecast(1);
    insertDelay(1);
    insertCancellation(1);

    db.prepare("DELETE FROM forecasts WHERE id = 1").run();
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO forecasts (category, amount, frequency, target_month) VALUES ('Rent', -900, 'monthly', '2026-01')`)
      .run();

    expect(Number(lastInsertRowid)).to.equal(1);
    expect(delays()).to.deep.equal([]);
    expect(cancellations()).to.deep.equal([]);
  });

  it("keeps one delay per forecast and month, and one cancellation per forecast and month", async function () {
    await migrate();
    insertForecast(1);
    insertDelay(1);
    insertCancellation(1);

    expect(() => insertDelay(1)).to.throw(/UNIQUE/);
    expect(() => insertCancellation(1)).to.throw(/UNIQUE/);
  });
});
