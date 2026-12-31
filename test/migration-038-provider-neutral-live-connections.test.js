const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const V07_SCHEMA_VERSION = 37;

describe("Migration 038: provider-neutral live connections", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: V07_SCHEMA_VERSION,
    });
  });

  afterEach(function () {
    db.close();
  });

  function columnNames(table) {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  }

  it("upgrades a v0.7.x database: Teller columns gone, provider-neutral columns added", async function () {
    const bankId = db.prepare("INSERT INTO banks (name) VALUES ('Old Bank')").run().lastInsertRowid;
    db.prepare(
      `INSERT INTO bank_live_connections (bank_id, institution_id, teller_enrollment_id, teller_account_id)
       VALUES (?, 'chase', 'enr_1', 'acc_1')`,
    ).run(bankId);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    const columns = columnNames("bank_live_connections");
    expect(columns).to.include.members(["account_id", "provider", "external_account_id"]);
    expect(columns.filter((c) => /teller/i.test(c))).to.deep.equal([]);
  });

  it("drops Teller connections, which can no longer sync, and keeps the bank", async function () {
    const bankId = db.prepare("INSERT INTO banks (name) VALUES ('Old Bank')").run().lastInsertRowid;
    db.prepare(
      `INSERT INTO bank_live_connections (bank_id, institution_id, teller_enrollment_id)
       VALUES (?, 'chase', 'enr_1')`,
    ).run(bankId);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_live_connections").get().n).to.equal(0);
    expect(db.prepare("SELECT name FROM banks WHERE id = ?").get(bankId).name).to.equal("Old Bank");
  });
});
