const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const {
  NEEDS_BUCKET_COLOR,
  WANTS_BUCKET_COLOR,
  SAVINGS_BUCKET_COLOR,
} = require("../dist/services/defaultCategoryBuckets");
const { PALETTE } = require("../dist/views/palette");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 66;
const COLORS_VERSION = 67;

describe("Needs teal, Wants violet, Invest burnt orange (#1252)", function () {
  this.timeout(30000);

  describe("constants", () => {
    it("are the palette's bucket tokens", () => {
      expect([NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR, SAVINGS_BUCKET_COLOR]).to.deep.equal([
        PALETTE["--needs"],
        PALETTE["--wants"],
        PALETTE["--savings"],
      ]);
    });
  });

  describe("migration 067", () => {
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
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PRE_VERSION });
      const insertRule = (name, buckets) => {
        const id = db.prepare("INSERT INTO budget_rules (name, is_active) VALUES (?, 0)").run(name).lastInsertRowid;
        const insert = db.prepare(
          "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, ?, ?, ?, ?)",
        );
        buckets.forEach(([bucket, color], order) => insert.run(id, bucket, 20, order, color));
      };
      insertRule("Seeded by 066", [["Needs", "#4CAF50"], ["wants ", "#2196f3"], ["Invest", "#FF9800"]]);
      insertRule("Older seeds", [["Needs", "#dc3545"], ["Wants", "#ffc107"], ["Savings", "#28a745"]]);
      insertRule("Own colors", [["Needs", "#123456"], ["Wants", "#FF9800"], ["Invest", "#4CAF50"]]);
      insertRule("Custom buckets", [["Fun", "#4CAF50"], ["Debt", "#2196F3"]]);
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: COLORS_VERSION });
    });

    afterEach(() => db.close());

    it("recolours the seeded rule from migration 009", () => {
      expect(colors("50/30/20 Rule")).to.deep.equal(["Needs:#00897b", "Wants:#7e57c2", "Invest:#c2611a", "Ignore:#9E9E9E"]);
    });

    it("recolours every service-seeded color, old or new", () => {
      expect(colors("Seeded by 066")).to.deep.equal(["Needs:#00897b", "wants :#7e57c2", "Invest:#c2611a"]);
      expect(colors("Older seeds")).to.deep.equal(["Needs:#00897b", "Wants:#7e57c2", "Savings:#c2611a"]);
    });

    it("keeps a color the household picked", () => {
      expect(colors("Own colors")).to.deep.equal(["Needs:#123456", "Wants:#FF9800", "Invest:#4CAF50"]);
    });

    it("leaves custom rule buckets alone", () => {
      expect(colors("Custom buckets")).to.deep.equal(["Fun:#4CAF50", "Debt:#2196F3"]);
    });
  });
});
