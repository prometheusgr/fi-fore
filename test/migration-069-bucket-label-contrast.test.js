const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");

describe("Darker Needs and Invest fills for white labels (#1274)", function () {
  this.timeout(30000);
  let db;

  const colors = (ruleName) =>
    db
      .prepare(
        "SELECT rc.name, rc.color_code FROM rule_categories rc JOIN budget_rules br ON br.id = rc.budget_rule_id WHERE br.name = ? ORDER BY rc.display_order",
      )
      .all(ruleName)
      .map((row) => `${row.name}:${row.color_code}`);

  beforeEach(async () => {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: 68 });
    const insertRule = (name, buckets) => {
      const id = db.prepare("INSERT INTO budget_rules (name, is_active) VALUES (?, 0)").run(name).lastInsertRowid;
      const insert = db.prepare(
        "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, ?, ?, ?, ?)",
      );
      buckets.forEach(([bucket, color], order) => insert.run(id, bucket, 20, order, color));
    };
    insertRule("Seeded by 067", [["Needs", "#00897B"], ["Wants", "#7e57c2"], ["Invest", "#c2611a"]]);
    insertRule("Savings seed", [["Needs", "#00897b"], ["Savings", "#C2611A"]]);
    insertRule("Own colors", [["Needs", "#123456"], ["Invest", "#4CAF50"]]);
    insertRule("Custom buckets", [["Fun", "#00897b"], ["Debt", "#c2611a"]]);
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: 69 });
  });

  afterEach(() => db.close());

  it("recolours the 067 Needs and Invest seeds, keeping Wants", () => {
    expect(colors("Seeded by 067")).to.deep.equal(["Needs:#00796b", "Wants:#7e57c2", "Invest:#a8530f"]);
    expect(colors("Savings seed")).to.deep.equal(["Needs:#00796b", "Savings:#a8530f"]);
  });

  it("keeps household-picked and custom bucket colors", () => {
    expect(colors("Own colors")).to.deep.equal(["Needs:#123456", "Invest:#4CAF50"]);
    expect(colors("Custom buckets")).to.deep.equal(["Fun:#00897b", "Debt:#c2611a"]);
  });
});
