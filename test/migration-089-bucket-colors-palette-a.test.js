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
const PRE_VERSION = 88;
const COLORS_VERSION = 89;

describe("Bucket colours: palette A, petrol, deep violet, orchid (#2380)", function () {
  this.timeout(30000);

  it("seeds and tokens are petrol, deep violet and orchid, Other unchanged", () => {
    expect([NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR, SAVINGS_BUCKET_COLOR]).to.deep.equal(["#225c60", "#65398f", "#b55386"]);
    expect([PALETTE["--needs"], PALETTE["--wants"], PALETTE["--savings"]]).to.deep.equal(["#225c60", "#65398f", "#b55386"]);
    expect(PALETTE["--bucket-other"]).to.equal("var(--text-disabled)");
    expect(PALETTE["--text-disabled"]).to.equal("#8a939f");
  });

  describe("migration 089", () => {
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
      insertRule("Seeded", [["Needs", "#00796b"], ["Wants", "#7e57c2"], ["Savings", "#a8530f"]]);
      insertRule("Seeded, other spelling", [[" needs", "#00796B"], ["WANTS ", "#7E57C2"], ["savings", "#A8530F"]]);
      insertRule("Own colors", [["Needs", "#123456"], ["Wants", "#00796b"], ["Savings", "#7e57c2"]]);
      insertRule("Custom buckets", [["Fun", "#00796b"], ["Debt", "#a8530f"]]);
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: COLORS_VERSION });
    });

    afterEach(() => db.close());

    it("recolours the seeded bucket colours a household never changed", () => {
      expect(colors("Seeded")).to.deep.equal(["Needs:#225c60", "Wants:#65398f", "Savings:#b55386"]);
      expect(colors("Seeded, other spelling")).to.deep.equal([" needs:#225c60", "WANTS :#65398f", "savings:#b55386"]);
    });

    it("keeps a colour the household picked, and custom buckets", () => {
      expect(colors("Own colors")).to.deep.equal(["Needs:#123456", "Wants:#00796b", "Savings:#7e57c2"]);
      expect(colors("Custom buckets")).to.deep.equal(["Fun:#00796b", "Debt:#a8530f"]);
    });
  });
});
