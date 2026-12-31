const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const VERSION = 86;

describe("Migration 086: rebuild the bucket cache seeding left empty (#2312)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION - 1 });
  });

  afterEach(function () {
    db.close();
  });

  it("fills a category's inherited bucket into the cache and keeps it idempotent", async function () {
    const ruleId = Number(db.prepare("INSERT INTO budget_rules (name, is_active) VALUES ('R', 1)").run().lastInsertRowid);
    const wants = Number(db.prepare("INSERT INTO rule_categories (budget_rule_id, name, color_code, percentage) VALUES (?, 'Wants', '#fff', 30)").run(ruleId).lastInsertRowid);
    const parent = Number(db.prepare("INSERT INTO categories (name, parent_id, sort_order) VALUES ('Fun', NULL, 0)").run().lastInsertRowid);
    const child = Number(db.prepare("INSERT INTO categories (name, parent_id, sort_order) VALUES ('Hair', ?, 0)").run(parent).lastInsertRowid);
    db.prepare("INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?)").run(parent, wants);
    db.prepare("DELETE FROM effective_category_mappings").run();

    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: VERSION });

    const rows = db.prepare("SELECT original_category_id AS id, mapped_rule_category_id AS bucket FROM effective_category_mappings ORDER BY id").all();
    expect(rows).to.deep.equal([{ id: parent, bucket: wants }, { id: child, bucket: wants }]);
  });
});
