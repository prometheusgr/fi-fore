const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const BEFORE_IGNORE_CASE = 45;

describe("Migration 046: category names ignore case (#661)", function () {
  this.timeout(30000);

  let db;

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({
      targetVersion: BEFORE_IGNORE_CASE,
    });
    db.exec(
      "DELETE FROM category_rule_mappings; DELETE FROM effective_category_mappings; DELETE FROM categories; DELETE FROM rule_categories; DELETE FROM budget_rules",
    );
  });

  afterEach(function () {
    db.close();
  });

  const migrate = () => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();

  function insertCategory(id, name, parentId) {
    db.prepare("INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)").run(id, name, parentId);
  }

  function insertTransaction(category) {
    db.prepare(
      `INSERT INTO transactions (date, account, description, amount, category)
       VALUES ('2026-01-01', 'Checking', 'x', -5, ?)`,
    ).run(category);
  }

  function insertNote(month, category, notes) {
    db.prepare(
      "INSERT INTO category_reconciliation_notes (month, category, notes) VALUES (?, ?, ?)",
    ).run(month, category, notes);
  }

  function insertRule(ruleId, ruleCategoryIds) {
    db.prepare("INSERT INTO budget_rules (id, name) VALUES (?, ?)").run(ruleId, `Rule ${ruleId}`);
    for (const id of ruleCategoryIds) {
      db.prepare(
        "INSERT INTO rule_categories (id, budget_rule_id, name, percentage) VALUES (?, ?, ?, 10)",
      ).run(id, ruleId, `Bucket ${id}`);
    }
  }

  function mapCategory(categoryId, ruleCategoryId) {
    db.prepare(
      "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?)",
    ).run(categoryId, ruleCategoryId);
  }

  it("keeps the oldest spelling, nested or not, and drops the others", async function () {
    insertCategory(101, "Expense", null);
    insertCategory(102, "gas", 101);
    insertCategory(103, "Gas", null);
    insertCategory(104, " GAS ", 101);

    await migrate();

    expect(db.prepare("SELECT id, name, parent_id FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 101, name: "Expense", parent_id: null },
      { id: 102, name: "gas", parent_id: 101 },
    ]);
  });

  it("makes the only spelling of Income the Income root", async function () {
    insertCategory(1, "Expense", null);
    insertCategory(5, " INCOME", 1);

    await migrate();

    expect(db.prepare("SELECT id, name, parent_id FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 1, name: "Expense", parent_id: null },
      { id: 5, name: "Income", parent_id: null },
    ]);
  });

  it("moves every spelling's transactions and forecasts to the kept name", async function () {
    insertCategory(101, "Gas", null);
    insertCategory(102, "gas", null);
    insertTransaction("gas");
    insertTransaction(" GAS ");
    insertTransaction("Gas");
    insertTransaction("Gasoline");
    db.prepare("INSERT INTO forecasts (category, amount, frequency) VALUES ('gas', -50, 'monthly')").run();

    await migrate();

    expect(db.prepare("SELECT category FROM transactions ORDER BY id").all().map((r) => r.category))
      .to.deep.equal(["Gas", "Gas", "Gas", "Gasoline"]);
    expect(db.prepare("SELECT category FROM forecasts").all().map((r) => r.category))
      .to.deep.equal(["Gas"]);
  });

  it("moves a dropped category's sub-categories under the kept one", async function () {
    insertCategory(101, "Gas", null);
    insertCategory(102, "gas", null);
    insertCategory(103, "Diesel", 102);

    await migrate();

    expect(db.prepare("SELECT parent_id FROM categories WHERE id = 103").get().parent_id).to.equal(101);
  });

  it("lifts a kept category filed deep under a dropped spelling to that spelling's place", async function () {
    insertCategory(1, "Expense", null);
    insertCategory(10, "gas", 1);
    insertCategory(5, "Car", 10);
    insertCategory(3, "Gas", 5);

    await migrate();

    expect(db.prepare("SELECT id, parent_id FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 1, parent_id: null },
      { id: 3, parent_id: 1 },
      { id: 5, parent_id: 3 },
    ]);
  });

  it("makes categories roots rather than leave a loop between two merges", async function () {
    insertCategory(1, "Expense", null);
    insertCategory(4, "gas", 1);
    insertCategory(5, "oil", 1);
    insertCategory(2, "Gas", 5);
    insertCategory(3, "Oil", 4);

    await migrate();

    expect(db.prepare("SELECT id, parent_id FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 1, parent_id: null },
      { id: 2, parent_id: null },
      { id: 3, parent_id: null },
    ]);
  });

  it("merges same-month notes, kept name first, and keeps other months", async function () {
    insertCategory(101, "Gas", null);
    insertCategory(102, "gas", null);
    insertNote("2026-01", "gas", "second");
    insertNote("2026-01", "Gas", "first");
    insertNote("2026-01", "GAS", "  ");
    insertNote("2026-02", "gas", "february");

    await migrate();

    expect(
      db.prepare("SELECT month, category, notes FROM category_reconciliation_notes ORDER BY month").all(),
    ).to.deep.equal([
      { month: "2026-01", category: "Gas", notes: "first\n\nsecond" },
      { month: "2026-02", category: "Gas", notes: "february" },
    ]);
  });

  it("gives the kept category a dropped one's budget bucket only when it has none in that rule", async function () {
    insertRule(901, [11, 12]);
    insertRule(902, [21]);
    insertCategory(101, "Gas", null);
    insertCategory(102, "gas", null);
    mapCategory(101, 11);
    mapCategory(102, 12);
    mapCategory(102, 21);

    await migrate();

    expect(
      db.prepare("SELECT category_id, rule_category_id FROM category_rule_mappings ORDER BY rule_category_id").all(),
    ).to.deep.equal([
      { category_id: 101, rule_category_id: 11 },
      { category_id: 101, rule_category_id: 21 },
    ]);
    expect(
      db.prepare("SELECT original_category_id, mapped_rule_category_id FROM effective_category_mappings").all(),
    ).to.deep.equal([{ original_category_id: 101, mapped_rule_category_id: 11 }]);
  });

  it("survives bucket mappings left behind by a deleted budget rule", async function () {
    insertCategory(101, "Gas", null);
    insertCategory(102, "gas", null);
    mapCategory(101, 7);
    mapCategory(102, 7);

    await migrate();

    expect(
      db.prepare("SELECT category_id, rule_category_id FROM category_rule_mappings").all(),
    ).to.deep.equal([{ category_id: 101, rule_category_id: 7 }]);
  });

  it("keeps the Income root's own spelling over an older lowercase one", async function () {
    insertCategory(3, "income", null);
    insertCategory(80, "Income", null);
    insertCategory(81, "Salary", 3);

    await migrate();

    expect(db.prepare("SELECT id, name, parent_id FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 80, name: "Income", parent_id: null },
      { id: 81, name: "Salary", parent_id: 80 },
    ]);
  });

  it("trims the names it keeps, and the rows that use them", async function () {
    insertCategory(5, " Fuel ", null);
    insertCategory(9, "Fuel", null);
    insertCategory(10, " Rent", null);
    insertTransaction("Fuel");
    insertTransaction(" Rent");

    await migrate();

    expect(db.prepare("SELECT id, name FROM categories ORDER BY id").all()).to.deep.equal([
      { id: 5, name: "Fuel" },
      { id: 10, name: "Rent" },
    ]);
    expect(db.prepare("SELECT category FROM transactions ORDER BY id").all().map((r) => r.category))
      .to.deep.equal(["Fuel", "Rent"]);
  });

  it("rejects a new category that differs only in case or spaces", async function () {
    await migrate();
    insertCategory(101, "Gas", null);

    expect(() => insertCategory(102, "gas", null)).to.throw(/UNIQUE/);
    expect(() => insertCategory(103, " Gas ", null)).to.throw(/UNIQUE/);
  });
});
