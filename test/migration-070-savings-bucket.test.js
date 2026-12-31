const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 69;
const SAVINGS_VERSION = 70;

describe("Migration 070: the 20% bucket is named Savings again (#1506)", function () {
  this.timeout(30000);

  let db;

  const names = () =>
    db.prepare("SELECT name, color_code FROM rule_categories ORDER BY budget_rule_id, display_order").all();

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PRE_VERSION });
    const rule = db.prepare("INSERT INTO budget_rules (name, is_active) VALUES ('Own rule', 0)").run().lastInsertRowid;
    db.prepare(
      "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, ' invest', 20, 0, '#123456')",
    ).run(rule);
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: SAVINGS_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("renames every Invest bucket to Savings and keeps its color", function () {
    const buckets = names();

    expect(buckets.filter((bucket) => bucket.name.trim().toLowerCase() === "invest")).to.deep.equal([]);
    expect(buckets.filter((bucket) => bucket.name === "Savings").map((bucket) => bucket.color_code)).to.deep.equal([
      "#a8530f",
      "#123456",
    ]);
  });

  it("names Savings in the seeded rule's description", function () {
    const { description } = db.prepare("SELECT description FROM budget_rules WHERE name = '50/30/20 Rule'").get();

    expect(description).to.equal("50% needs, 30% wants, 20% savings");
  });
});
