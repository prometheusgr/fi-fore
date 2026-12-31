const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const VERSION = 111;

describe("Migration 111: a plan item's card, once chosen, outranks its words (#2731)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION - 1 });
    const card = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Visa', 'credit')").run().lastInsertRowid;
    db.prepare("INSERT INTO forecasts (category, amount, frequency, notes, card_account_id) VALUES ('Bills', -900, 'monthly', 'Credit Card Payment, Visa', ?)").run(card);
    db.prepare("INSERT INTO forecasts (category, amount, frequency, notes) VALUES ('Bills', -200, 'monthly', 'Credit Card Payment')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("marks an item already saved for a card as chosen, and leaves an older one to its words", function () {
    expect(db.prepare("SELECT notes, card_chosen FROM forecasts ORDER BY id").all()).to.deep.equal([
      { notes: "Credit Card Payment, Visa", card_chosen: 1 },
      { notes: "Credit Card Payment", card_chosen: 0 },
    ]);
  });

  it("keeps the choice when the card is deleted, so the item pays no card instead of every card", function () {
    db.prepare("DELETE FROM accounts WHERE name = 'Visa'").run();
    expect(db.prepare("SELECT card_account_id, card_chosen FROM forecasts ORDER BY id LIMIT 1").get()).to.deep.equal({ card_account_id: null, card_chosen: 1 });
  });
});
