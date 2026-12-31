const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PENDING_VERSION = 81;

describe("Migration 081: an opening remembers the pending it backed out (#2082)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PENDING_VERSION - 1 });
  });

  afterEach(function () {
    db.close();
  });

  function snapshot(balanceDate, opening, pending, baseline = null) {
    const id = Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')").run(`Checking ${balanceDate}`).lastInsertRowid);
    db.prepare("INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total, history_baseline) VALUES (?, ?, 4000, ?, ?, ?, ?)")
      .run(id, balanceDate, balanceDate, opening, pending, baseline);
    return id;
  }

  const rowOf = (accountId) => db.prepare("SELECT opening_pending, history_window_baseline FROM bank_balance_snapshots WHERE account_id = ?").get(accountId);
  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PENDING_VERSION });

  it("gives each opening its snapshot's pending total, and a snapshot without one none", async function () {
    const opening = snapshot("2026-10-19", 4120, -120);
    const later = snapshot("2026-10-20", null, -30);

    await migrate();

    expect(rowOf(opening)).to.deep.equal({ opening_pending: -120, history_window_baseline: null });
    expect(rowOf(later).opening_pending).to.equal(null);
  });

  it("leaves a baseline held before it with no window, so it settles as it would have", async function () {
    const held = snapshot("2026-10-19", 4120, -120, -300);

    await migrate();

    expect(rowOf(held).history_window_baseline).to.equal(null);
  });
});
