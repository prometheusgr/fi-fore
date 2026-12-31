const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const OWNED_VERSION = 98;

describe("Migration 098: owned assets (#2501)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: OWNED_VERSION });
    db.pragma("foreign_keys = ON");
    db.prepare("INSERT INTO accounts (id, name, account_type) VALUES (7, 'Home loan', 'credit')").run();
  });

  afterEach(function () {
    db.close();
  });

  const insert = (kind, loan = null) =>
    db.prepare("INSERT INTO owned_assets (kind, name, value, value_month, loan_account_id) VALUES (?, 'Home', 410000, '2026-11', ?)").run(kind, loan);

  it("keeps a home, a car or another thing, with its value, the month of that value and the loan that paid for it", function () {
    insert("home", 7);
    insert("car");
    insert("other");
    const rows = db.prepare("SELECT kind, name, value, value_month, loan_account_id FROM owned_assets ORDER BY id").all();
    expect(rows.map((r) => [r.kind, r.loan_account_id])).to.deep.equal([["home", 7], ["car", null], ["other", null]]);
    expect(rows[0]).to.include({ name: "Home", value: 410000, value_month: "2026-11" });
  });

  it("refuses another kind and a negative value", function () {
    expect(() => insert("boat")).to.throw(/CHECK/);
    expect(() => db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('car', 'Car', -1, '2026-11')").run()).to.throw(/CHECK/);
  });

  it("leaves the thing with no loan when its loan account is deleted", function () {
    insert("home", 7);
    db.prepare("DELETE FROM accounts WHERE id = 7").run();
    expect(db.prepare("SELECT name, loan_account_id FROM owned_assets").get()).to.deep.equal({ name: "Home", loan_account_id: null });
  });
});
