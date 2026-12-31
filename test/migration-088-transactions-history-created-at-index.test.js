const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const INDEX_VERSION = 88;
const LAST_IMPORT_SQL = "SELECT MAX(created_at) AS at FROM transactions WHERE is_history = 0";

describe("Migration 088: transactions(is_history, created_at) index (#2368)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: INDEX_VERSION - 1 });
    const accountId = Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run().lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO transactions (date, account_id, description, amount, category, is_history, created_at) VALUES ('2026-01-05', ${accountId}, 'Row', -1, 'Misc', ?, ?)`,
    );
    insert.run(0, "2026-02-01 10:00:00");
    insert.run(0, "2026-03-01 10:00:00");
    insert.run(1, "2026-04-01 10:00:00");
  });

  afterEach(function () {
    db.close();
  });

  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: INDEX_VERSION });
  const plan = () => db.prepare(`EXPLAIN QUERY PLAN ${LAST_IMPORT_SQL}`).all().map((row) => row.detail).join(" | ");

  it("turns the last-import lookup from a table pass into an index lookup", async function () {
    expect(plan()).to.not.include("INDEX");

    await migrate();

    expect(plan()).to.match(/USING (COVERING )?INDEX idx_transactions_is_history_created_at/);
  });

  it("indexes the query the repository really runs", function () {
    const source = fs.readFileSync(path.join(__dirname, "..", "src", "repositories", "CheckInRepository.ts"), "utf8");
    expect(source).to.include(`"${LAST_IMPORT_SQL}"`);
  });

  it("keeps the answer: the newest non-history import, history rows still ignored", async function () {
    await migrate();

    expect(db.prepare(LAST_IMPORT_SQL).get()).to.deep.equal({ at: "2026-03-01 10:00:00" });
  });

  it("runs twice without error", async function () {
    await migrate();
    db.exec("DELETE FROM schema_migrations WHERE version = 88");

    await migrate();

    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'idx_transactions_is_history_created_at'").get().n).to.equal(1);
  });
});
