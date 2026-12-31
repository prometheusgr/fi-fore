const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");

describe("Migration 054: transfers table and transactions.transfer_id (#804)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: 53 });
  });

  afterEach(function () {
    db.close();
  });

  it("leaves existing transactions untouched, with a NULL transfer_id", async function () {
    db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run();
    const insert = db.prepare(
      "INSERT INTO transactions (date, account, description, amount, category) VALUES (?, ?, ?, ?, ?)",
    );
    insert.run("2026-01-05", "Checking", "Rent", -1200, "Housing");
    insert.run("2026-01-06", "Checking", "Pay", 3000, "Income");
    const before = db.prepare("SELECT * FROM transactions ORDER BY id").all();

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: 54 });

    const after = db.prepare("SELECT * FROM transactions ORDER BY id").all();
    expect(after).to.have.length(before.length);
    after.forEach((row, i) => {
      const { transfer_id, ...rest } = row;
      expect(transfer_id).to.equal(null);
      expect(rest).to.deep.equal(before[i]);
    });
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get().n).to.equal(0);
  });
});
