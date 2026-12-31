const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { OWNED_GROWTH_RATE_MIN, OWNED_GROWTH_RATE_MAX, DEFAULT_OWNED_RATES } = require("../dist/models/OwnedAsset");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const RATE_VERSION = 100;

describe("Migration 100: owned_assets.growth_rate and the owned defaults (#2611)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: RATE_VERSION - 1 });
    db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('car', 'Car', 20000, '2026-11')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: RATE_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves a thing made before it with no rate of its own, so it changes at its kind's default", function () {
    expect(db.prepare("SELECT growth_rate FROM owned_assets").get()).to.deep.equal({ growth_rate: null });
  });

  it("keeps a rate of its own, a loss too", function () {
    db.prepare("UPDATE owned_assets SET growth_rate = -12.5").run();
    expect(db.prepare("SELECT growth_rate FROM owned_assets").get().growth_rate).to.equal(-12.5);
  });

  it("refuses a rate below -50% or past 20% a year", function () {
    expect(() => db.prepare("UPDATE owned_assets SET growth_rate = -50.5").run()).to.throw(/CHECK constraint/);
    expect(() => db.prepare("UPDATE owned_assets SET growth_rate = 20.5").run()).to.throw(/CHECK constraint/);
  });

  it("adds the home, car and other defaults beside Savings interest and Investments growth", function () {
    const rows = db.prepare("SELECT setting_key, setting_value, min_value, max_value FROM projection_settings WHERE setting_key LIKE '%_value_rate' ORDER BY setting_key").all();
    expect(rows).to.deep.equal([
      { setting_key: "car_value_rate", setting_value: -15, min_value: -50, max_value: 20 },
      { setting_key: "home_value_rate", setting_value: 3, min_value: -50, max_value: 20 },
      { setting_key: "other_value_rate", setting_value: 0, min_value: -50, max_value: 20 },
    ]);
  });

  it("matches the bounds and defaults the app checks against", function () {
    expect([OWNED_GROWTH_RATE_MIN, OWNED_GROWTH_RATE_MAX]).to.deep.equal([-50, 20]);
    expect(DEFAULT_OWNED_RATES).to.deep.equal({ home: 3, car: -15, other: 0 });
  });
});
