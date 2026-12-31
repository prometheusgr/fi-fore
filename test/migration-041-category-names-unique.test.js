const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const BEFORE_UNIQUE_NAMES = 40;

describe("Migration 041: category names are unique (#391)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: BEFORE_UNIQUE_NAMES,
    });
    db.exec("DELETE FROM category_rule_mappings; DELETE FROM categories");
  });

  afterEach(function () {
    db.close();
  });

  function insertCategory(id, name, parentId) {
    db.prepare("INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)").run(id, name, parentId);
  }

  it("keeps the oldest name and numbers the later duplicates", async function () {
    insertCategory(101, "Food", null);
    insertCategory(102, "Transport", null);
    insertCategory(103, "Other", 101);
    insertCategory(104, "Other", 102);
    insertCategory(105, "Other", 102);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(
      db.prepare("SELECT id, name FROM categories WHERE id >= 103 ORDER BY id").all(),
    ).to.deep.equal([
      { id: 103, name: "Other" },
      { id: 104, name: "Other (2)" },
      { id: 105, name: "Other (3)" },
    ]);
  });

  it("lets a root keep its name so Income stays the income root", async function () {
    insertCategory(101, "Money In", null);
    insertCategory(102, "Income", 101);
    insertCategory(103, "Income", null);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT id, name FROM categories WHERE id >= 102 ORDER BY id").all()).to.deep.equal([
      { id: 102, name: "Income (2)" },
      { id: 103, name: "Income" },
    ]);
  });

  it("falls back to the id when the numbered name is already taken", async function () {
    insertCategory(101, "Other", null);
    insertCategory(102, "Other", null);
    insertCategory(103, "Other (2)", null);

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(db.prepare("SELECT id, name FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 101, name: "Other" },
      { id: 102, name: "Other (#102)" },
      { id: 103, name: "Other (2)" },
    ]);
  });

  it("leaves transactions on the category that keeps the name", async function () {
    insertCategory(101, "Food", null);
    insertCategory(102, "Transport", null);
    insertCategory(103, "Other", 101);
    insertCategory(104, "Other", 102);
    db.prepare(
      `INSERT INTO transactions (date, account, description, amount, category)
       VALUES ('2026-01-01', 'Checking', 'x', -5, 'Other')`,
    ).run();

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

    expect(
      db.prepare("SELECT c.id FROM transactions t JOIN categories c ON c.name = t.category").all(),
    ).to.deep.equal([{ id: 103 }]);
  });

  it("rejects a second category with the same name under another parent", async function () {
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
    insertCategory(101, "Food", null);
    insertCategory(102, "Transport", null);
    insertCategory(103, "Other", 101);

    expect(() => insertCategory(104, "Other", 102)).to.throw(/UNIQUE/);
  });
});
