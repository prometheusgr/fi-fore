const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const INVEST_BUCKET = "Invest";

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 63;
const INVEST_VERSION = 64;

describe("Migration 064: the 20% bucket is named Invest (#1014)", function () {
  this.timeout(30000);

  let db;

  const buckets = () =>
    db.prepare("SELECT budget_rule_id, name, color_code FROM rule_categories ORDER BY budget_rule_id, display_order").all();

  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PRE_VERSION });
    const ruleId = (name) =>
      db.prepare("INSERT INTO budget_rules (name, is_active) VALUES (?, 0)").run(name).lastInsertRowid;
    const service = ruleId("Created by the app");
    db.prepare(
      "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, 'Savings', 20, 2, '#28a745')",
    ).run(service);
    const custom = ruleId("Own colors");
    db.prepare(
      "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, 'savings', 20, 2, '#123456')",
    ).run(custom);
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: INVEST_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("renames every Savings bucket to Invest", function () {
    const names = buckets().map((bucket) => bucket.name);

    expect(names).to.include(INVEST_BUCKET);
    expect(names.filter((name) => name.toLowerCase() === "savings")).to.deep.equal([]);
    expect(names.filter((name) => name === INVEST_BUCKET)).to.have.length(3);
  });

  it("gives seeded Invest buckets one color and keeps a household's own", function () {
    const colors = buckets()
      .filter((bucket) => bucket.name === INVEST_BUCKET)
      .map((bucket) => bucket.color_code);

    expect(colors).to.deep.equal(["#FF9800", "#FF9800", "#123456"]);
  });

  it("names Invest in the seeded rule's description", function () {
    const { description } = db.prepare("SELECT description FROM budget_rules WHERE name = '50/30/20 Rule'").get();

    expect(description).to.equal("50% needs, 30% wants, 20% invest");
  });
});
