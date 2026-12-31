const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");

describe("Migration 056: transfer auto-pairing (#979)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: 55 });
  });

  afterEach(function () {
    db.close();
  });

  it("keeps existing transfers and transactions, marking old transfers as not auto-paired", async function () {
    db.prepare("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'Visa','credit')").run();
    db.prepare("INSERT INTO transfers (from_account_id, to_account_id) VALUES (1, 2)").run();
    db.prepare(
      "INSERT INTO transactions (date, account, description, amount, category, transfer_id) VALUES ('2026-01-09','Checking','Card',-400,'Uncategorized',1)",
    ).run();

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT auto_paired FROM transfers").get().auto_paired).to.equal(0);
    expect(db.prepare("SELECT transfer_id FROM transactions").get().transfer_id).to.equal(1);
  });

  it("stores one dismissal per ordered pair and drops it with either transaction", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
    const insert = db.prepare(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-09',NULL,'t',1,'x')",
    );
    insert.run();
    insert.run();
    db.prepare("INSERT INTO transfer_pair_dismissals (low_transaction_id, high_transaction_id) VALUES (1, 2)").run();

    expect(() =>
      db.prepare("INSERT INTO transfer_pair_dismissals (low_transaction_id, high_transaction_id) VALUES (2, 1)").run(),
    ).to.throw();
    db.prepare("DELETE FROM transactions WHERE id = 2").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfer_pair_dismissals").get().n).to.equal(0);
  });
});
