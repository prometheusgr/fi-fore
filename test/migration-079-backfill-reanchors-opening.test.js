const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const REANCHOR_VERSION = 79;

describe("Migration 079: history a backfill added moves the bank's opening (#1971)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: REANCHOR_VERSION - 1 });
  });

  afterEach(function () {
    db.close();
  });

  function account(name) {
    return Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')").run(name).lastInsertRowid);
  }

  function row(accountId, date, amount, { history = 0, externalId = null, createdAt }) {
    db.prepare("INSERT INTO transactions (date, account_id, description, amount, category, is_history, external_id, created_at) VALUES (?, ?, 'Row', ?, 'Misc', ?, ?, ?)")
      .run(date, accountId, amount, history, externalId, createdAt);
  }

  function snapshot(accountId, balanceDate, opening, createdAt) {
    db.prepare("INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, created_at) VALUES (?, ?, 4000, ?, ?, ?)")
      .run(accountId, balanceDate, balanceDate, opening, createdAt);
  }

  const openings = (accountId) =>
    db.prepare("SELECT opening_balance FROM bank_balance_snapshots WHERE account_id = ? ORDER BY balance_date").all(accountId).map((r) => r.opening_balance);

  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: REANCHOR_VERSION });

  it("gives the opening up by the backfilled rows' net, so the account reads the bank's balance again", async function () {
    const id = account("Checking");
    row(id, "2026-10-05", 500, { externalId: "R1", createdAt: "2026-10-19 15:00:00" });
    snapshot(id, "2026-10-19", 3500, "2026-10-19 15:00:01");
    snapshot(id, "2026-10-20", null, "2026-10-20 15:00:00");
    row(id, "2026-03-20", -700, { history: 1, externalId: "O1", createdAt: "2026-10-20 15:00:02" });
    row(id, "2026-04-15", -500, { history: 1, externalId: "O2", createdAt: "2026-10-21 15:00:02" });

    await migrate();

    expect(openings(id)).to.deep.equal([4700, null]);
  });

  it("counts backfilled rows above older CSV history, which import without the history flag", async function () {
    const id = account("Checking");
    row(id, "2025-06-01", 900, { history: 0, createdAt: "2026-10-01 10:00:00" });
    snapshot(id, "2026-10-19", 3100, "2026-10-19 15:00:00");
    row(id, "2026-03-20", -1200, { history: 0, externalId: "O1", createdAt: "2026-10-20 15:00:00" });

    await migrate();

    expect(openings(id)).to.deep.equal([4300]);
  });

  it("keeps the opening of rows the bank's first balance was measured with, pending that posted later, and CSV history", async function () {
    const id = account("Checking");
    row(id, "2026-01-10", -300, { history: 1, externalId: "EARLY", createdAt: "2026-10-19 15:00:00" });
    row(id, "2026-10-14", -20, { externalId: "FIRST", createdAt: "2026-10-19 15:00:00" });
    snapshot(id, "2026-10-19", 3800, "2026-10-19 15:00:00");
    row(id, "2026-10-18", -100, { externalId: "P1", createdAt: "2026-10-20 15:00:00" });
    row(id, "2026-10-12", -40, { history: 1, externalId: "P2", createdAt: "2026-10-20 15:00:00" });
    row(id, "2026-02-01", -50, { history: 1, createdAt: "2026-10-20 15:00:00" });

    await migrate();

    expect(openings(id)).to.deep.equal([3800]);
  });

  it("leaves an account a statement balance anchors as it is", async function () {
    const id = account("Checking");
    snapshot(id, "2026-10-19", 3500, "2026-10-19 15:00:00");
    db.prepare("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-09-30', 3000)").run(id);
    row(id, "2026-03-20", -1200, { history: 1, externalId: "O1", createdAt: "2026-10-20 15:00:00" });

    await migrate();

    expect(openings(id)).to.deep.equal([3500]);
  });
});
