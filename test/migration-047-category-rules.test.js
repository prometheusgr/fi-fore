const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_RULES_SCHEMA_VERSION = 46;
const RULES_SCHEMA_VERSION = 47;

describe("Migration 047: category rules store (#535)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: PRE_RULES_SCHEMA_VERSION,
    });
  });

  afterEach(function () {
    db.close();
  });

  function insertTransaction(id, category, originalCategory) {
    db.prepare(
      `INSERT INTO transactions (id, date, account, description, amount, category, original_category)
       VALUES (?, '2026-03-15', 'Checking', 'VONS #2103', -42, ?, ?)`,
    ).run(id, category, originalCategory);
  }

  async function migrate() {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: RULES_SCHEMA_VERSION,
    });
  }

  function sources() {
    return db
      .prepare("SELECT id, category_source FROM transactions ORDER BY id")
      .all();
  }

  it("backfills existing transactions: changed category is 'user', the rest 'bank'", async function () {
    insertTransaction(1, "Groceries", "Merchandise");
    insertTransaction(2, "Merchandise", "Merchandise");
    insertTransaction(3, null, null);

    await migrate();

    expect(sources()).to.deep.equal([
      { id: 1, category_source: "user" },
      { id: 2, category_source: "bank" },
      { id: 3, category_source: "bank" },
    ]);
  });

  it("keeps a category that differs from the bank's only in case or spaces as 'bank'", async function () {
    // Migration 046 respelled categories to their canonical name without touching original_category.
    insertTransaction(1, "Groceries", " groceries ");

    await migrate();

    expect(sources()).to.deep.equal([{ id: 1, category_source: "bank" }]);
  });

  it("leaves existing transaction data untouched", async function () {
    insertTransaction(1, "Groceries", "Merchandise");
    const before = db
      .prepare("SELECT id, category, original_category, reviewed FROM transactions")
      .all();

    await migrate();

    expect(
      db
        .prepare("SELECT id, category, original_category, reviewed FROM transactions")
        .all(),
    ).to.deep.equal(before);
  });

  it("defaults a new transaction to 'bank' and rejects an unknown source", async function () {
    await migrate();
    insertTransaction(1, "Groceries", "Groceries");

    expect(sources()).to.deep.equal([{ id: 1, category_source: "bank" }]);
    expect(() =>
      db.prepare("UPDATE transactions SET category_source = 'guess' WHERE id = 1").run(),
    ).to.throw(/CHECK constraint/);
  });

  it("makes patterns unique per match type, ignoring case and surrounding spaces", async function () {
    await migrate();
    const categoryId = db
      .prepare("INSERT INTO categories (name) VALUES ('Groceries') RETURNING id")
      .get().id;
    const insertRule = db.prepare(
      "INSERT INTO category_rules (pattern, category_id) VALUES (?, ?)",
    );
    insertRule.run("VONS #2103", categoryId);

    expect(() => insertRule.run("  vons #2103 ", categoryId)).to.throw(
      /UNIQUE constraint/,
    );
    expect(
      db.prepare("SELECT match_type FROM category_rules").all(),
    ).to.deep.equal([{ match_type: "exact" }]);
  });

  it("refuses to delete a category that a rule points at", async function () {
    await migrate();
    const categoryId = db
      .prepare("INSERT INTO categories (name) VALUES ('Groceries') RETURNING id")
      .get().id;
    db.prepare(
      "INSERT INTO category_rules (pattern, category_id) VALUES ('VONS', ?)",
    ).run(categoryId);

    expect(() =>
      db.prepare("DELETE FROM categories WHERE id = ?").run(categoryId),
    ).to.throw(/FOREIGN KEY constraint/);
  });
});
