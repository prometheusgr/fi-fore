const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const VERSION = 103;

describe("Migration 103: owned_assets.purchase_month and the loan's originated month and term (#2695)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION - 1 });
    db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('home', 'Home', 400000, '2026-11')").run();
    db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Mortgage', 'credit')").run();
    db.prepare("INSERT INTO loans (account_id, annual_rate) VALUES (1, 5)").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves what was saved before with no purchase month, originated month or term", function () {
    expect(db.prepare("SELECT purchase_month FROM owned_assets").get()).to.deep.equal({ purchase_month: null });
    expect(db.prepare("SELECT originated_month, term_years FROM loans").get()).to.deep.equal({ originated_month: null, term_years: null });
  });

  it("keeps a YYYY-MM purchase month and refuses anything else", function () {
    db.prepare("UPDATE owned_assets SET purchase_month = '2018-06'").run();
    expect(db.prepare("SELECT purchase_month FROM owned_assets").get().purchase_month).to.equal("2018-06");
    expect(() => db.prepare("UPDATE owned_assets SET purchase_month = 'June 2018'").run()).to.throw(/CHECK constraint/);
    expect(() => db.prepare("UPDATE loans SET originated_month = '2018'").run()).to.throw(/CHECK constraint/);
  });

  it("keeps a term of 1 to 50 years and refuses 0 or 51", function () {
    db.prepare("UPDATE loans SET term_years = 30").run();
    expect(db.prepare("SELECT term_years FROM loans").get().term_years).to.equal(30);
    expect(() => db.prepare("UPDATE loans SET term_years = 0").run()).to.throw(/CHECK constraint/);
    expect(() => db.prepare("UPDATE loans SET term_years = 51").run()).to.throw(/CHECK constraint/);
  });
});
