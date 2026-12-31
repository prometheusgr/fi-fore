const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const VERSION = 109;

describe("Migration 109: owned_assets vehicle year, make and model (#2694)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION - 1 });
    db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('car', 'Car', 9500, '2026-11')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves what was saved before with no vehicle details", function () {
    expect(db.prepare("SELECT vehicle_year, vehicle_make, vehicle_model FROM owned_assets").get()).to.deep.equal({ vehicle_year: null, vehicle_make: null, vehicle_model: null });
  });

  it("keeps year, make and model as typed", function () {
    db.prepare("UPDATE owned_assets SET vehicle_year = '2019', vehicle_make = 'Mercedes-Benz', vehicle_model = 'C 300'").run();
    expect(db.prepare("SELECT vehicle_year, vehicle_make, vehicle_model FROM owned_assets").get()).to.deep.equal({ vehicle_year: "2019", vehicle_make: "Mercedes-Benz", vehicle_model: "C 300" });
  });
});
