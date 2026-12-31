const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_SIMPLEFIN_SCHEMA_VERSION = 43;

describe("Migration 044: SimpleFIN sync schema (#233)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_SIMPLEFIN_SCHEMA_VERSION,
    });
    db.prepare(
      "INSERT INTO transactions (date, account, description, amount, category) VALUES ('2026-01-01', 'Checking', 'Old row', -1, 'X')",
    ).run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
  });

  afterEach(function () {
    db.close();
  });

  function columnNames(table) {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  }

  function insertTxn(account, externalId) {
    return db
      .prepare(
        "INSERT INTO transactions (date, account, description, amount, category, external_id) VALUES ('2026-09-01', ?, 'Coffee', -4.5, 'Dining', ?)",
      )
      .run(account, externalId);
  }

  it("keeps existing transactions, with no external id", function () {
    const row = db.prepare("SELECT external_id FROM transactions WHERE description = 'Old row'").get();
    expect(row).to.deep.equal({ external_id: null });
  });

  it("rejects a second row with the same external id on the same account", function () {
    insertTxn("Checking", "TRN-1");
    expect(() => insertTxn("Checking", "TRN-1")).to.throw(/UNIQUE/);
  });

  it("allows the same external id on another account, and any number of rows without one", function () {
    insertTxn("Checking", "TRN-1");
    insertTxn("Credit Card", "TRN-1");
    insertTxn("Checking", null);
    insertTxn("Checking", null);
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE description = 'Coffee'").get().n).to.equal(4);
  });

  it("adds a household_secrets table keyed by name", function () {
    expect(columnNames("household_secrets")).to.deep.equal(["name", "ciphertext", "created_at"]);
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES ('simplefin', x'00')").run();
    expect(() =>
      db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES ('simplefin', x'01')").run(),
    ).to.throw(/UNIQUE|PRIMARY KEY/);
  });
});
