const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR } = require("../dist/services/defaultCategoryBuckets");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const PRE_VERSION = 65;
const COLORS_VERSION = 66;

describe("Needs and Wants have one seed color each (#1155)", function () {
  this.timeout(30000);

  describe("the default rule created by the app", () => {
    let dbManager;
    let services;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("needs-wants-colors"));
      services = createTestServices(dbManager);
      await dbManager.waitUntilReady();
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    it("matches the colors the migration-seeded rule has", async () => {
      const seeded = await services.budgetRuleService.getActiveBudgetRule();
      const colorOf = (rule, name) => {
        const bucket = rule.categories.find((category) => category.name === name);
        return bucket.color_code ?? bucket.colorCode;
      };
      const seededColors = [colorOf(seeded, "Needs"), colorOf(seeded, "Wants")];

      await dbManager.runAsync("DELETE FROM category_rule_mappings");
      await dbManager.runAsync("DELETE FROM rule_categories");
      await dbManager.runAsync("DELETE FROM budget_rules");
      await services.budgetRuleService.createDefault503020Rule();
      const created = await services.budgetRuleService.getActiveBudgetRule();

      expect([colorOf(created, "Needs"), colorOf(created, "Wants")]).to.deep.equal(seededColors);
      expect(seededColors).to.deep.equal([NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR]);
    });
  });

  describe("migration 066", () => {
    let db;

    const colors = () =>
      db
        .prepare("SELECT name, color_code FROM rule_categories WHERE budget_rule_id IN (SELECT id FROM budget_rules WHERE name IN ('Created by the app', 'Own colors')) ORDER BY budget_rule_id, display_order")
        .all()
        .map((row) => `${row.name}:${row.color_code}`);

    beforeEach(async () => {
      db = new BetterSqlite3(":memory:");
      db.pragma("foreign_keys = ON");
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: PRE_VERSION });
      const insertRule = (name, needs, wants) => {
        const id = db.prepare("INSERT INTO budget_rules (name, is_active) VALUES (?, 0)").run(name).lastInsertRowid;
        const insert = db.prepare(
          "INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, ?, ?, ?, ?)",
        );
        insert.run(id, "Needs", 50, 0, needs);
        insert.run(id, "Wants", 30, 1, wants);
      };
      insertRule("Created by the app", "#dc3545", "#ffc107");
      insertRule("Own colors", "#123456", "#abcdef");
      await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: COLORS_VERSION });
    });

    afterEach(() => db.close());

    it("gives the service-seeded colors the one seed color and keeps a household's own", () => {
      expect(colors()).to.deep.equal([
        "Needs:#4CAF50",
        "Wants:#2196F3",
        "Needs:#123456",
        "Wants:#abcdef",
      ]);
    });
  });
});
