const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const GROWTH_VERSION = 99;

describe("Migration 099: accounts.growth_rate (#2580)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: GROWTH_VERSION - 1 });
    db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: GROWTH_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves an account made before it with no rate of its own, so it grows at its kind's default", function () {
    expect(db.prepare("SELECT growth_rate FROM accounts").get()).to.deep.equal({ growth_rate: null });
  });

  it("keeps a rate of its own, a fraction of a percent too", function () {
    db.prepare("UPDATE accounts SET growth_rate = 0.1").run();
    expect(db.prepare("SELECT growth_rate FROM accounts").get().growth_rate).to.equal(0.1);
  });

  it("refuses a negative rate or one past 20% a year", function () {
    expect(() => db.prepare("UPDATE accounts SET growth_rate = -1").run()).to.throw(/CHECK constraint/);
    expect(() => db.prepare("UPDATE accounts SET growth_rate = 20.5").run()).to.throw(/CHECK constraint/);
  });
});
