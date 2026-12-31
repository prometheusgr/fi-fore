/**
 * Migration System — SQLite behaviour tests
 *
 * SQLite introspection is via sqlite_master, not information_schema or
 * sqlite_* functions. Booleans are stored as INTEGER (1/0).
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");
const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");

const EXPECTED_MIGRATION_COUNT = fs
  .readdirSync(MIGRATION_DIR)
  .filter((f) => /^\d+_.+\.sql$/.test(f)).length;

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `sqlite-mig-${label}-${Date.now()}-${process.pid}.sqlite`);
}

describe("Migration System (SQLite)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;

  beforeEach(async function () {
    dbPath = testDbPath("main");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
  });

  afterEach(async function () {
    if (dbManager) {
      try { await dbManager.close(); } catch (_) { /* ignore cleanup errors */ }
      DatabaseManager.clearTestInstance(dbPath);
    }
    for (const p of fs.readdirSync(TEST_DIR).filter(f => f.startsWith("sqlite-mig-") && f.endsWith(".sqlite"))) {
      try { fs.unlinkSync(path.join(TEST_DIR, p)); } catch (_) { /* ignore cleanup errors */ }
    }
  });

  // ─── Schema: tables ────────────────────────────────────────────────────────

  describe("Tables", function () {
    it("creates all required application tables", async function () {
      const rows = await dbManager.allAsync(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      );
      const names = rows.map((r) => r.name);

      const required = [
        "accounts",
        "budget_rules",
        "categories",
        "forecasts",
        "reconciliation_matches",
        "rule_categories",
        "scenarios",
        "schema_migrations",
        "statement_balances",
        "transactions",
        "user_preferences",
      ];
      for (const table of required) {
        expect(names, `expected table '${table}' to exist`).to.include(table);
      }
    });

    it("creates schema_migrations tracking table", async function () {
      const rows = await dbManager.allAsync(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
      );
      expect(rows).to.have.lengthOf(1);
    });
  });

  // ─── Schema: columns ───────────────────────────────────────────────────────

  describe("Column schemas", function () {
    it("transactions table has all required columns", async function () {
      const cols = await dbManager.allAsync("PRAGMA table_info(transactions)");
      const names = cols.map((c) => c.name);
      for (const col of ["id", "date", "account_id", "description", "amount", "category", "created_at"]) {
        expect(names, `expected column '${col}'`).to.include(col);
      }
    });

    it("forecasts table has all required columns", async function () {
      const cols = await dbManager.allAsync("PRAGMA table_info(forecasts)");
      const names = cols.map((c) => c.name);
      for (const col of ["id", "category", "amount", "frequency", "notes", "scenario_id"]) {
        expect(names, `expected column '${col}'`).to.include(col);
      }
    });

    it("accounts table has all required columns", async function () {
      const cols = await dbManager.allAsync("PRAGMA table_info(accounts)");
      const names = cols.map((c) => c.name);
      for (const col of ["id", "name", "account_type", "created_at", "updated_at"]) {
        expect(names, `expected column '${col}'`).to.include(col);
      }
    });

    it("user_preferences table has all required columns", async function () {
      const cols = await dbManager.allAsync("PRAGMA table_info(user_preferences)");
      const names = cols.map((c) => c.name);
      for (const col of ["id", "preference_key", "preference_value", "display_name", "description", "created_at", "updated_at"]) {
        expect(names, `expected column '${col}'`).to.include(col);
      }
    });
  });

  // ─── Schema: indexes ───────────────────────────────────────────────────────

  describe("Indexes", function () {
    it("creates performance indexes on key columns", async function () {
      const rows = await dbManager.allAsync(
        "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      );
      const names = rows.map((r) => r.name);

      const required = [
        "idx_transactions_date",
        "idx_transactions_category",
        "idx_transactions_account_id_date",
        "idx_categories_parent_id",
        "idx_accounts_name",
        "idx_forecasts_category",
        "idx_forecasts_scenario_id",
        "idx_budget_rules_active",
      ];
      for (const idx of required) {
        expect(names, `expected index '${idx}' to exist`).to.include(idx);
      }
    });
  });

  // ─── Migration tracking ────────────────────────────────────────────────────

  describe("Migration tracking", function () {
    it("records all migrations as applied", async function () {
      const rows = await dbManager.allAsync(
        "SELECT version, name FROM schema_migrations ORDER BY version"
      );
      expect(rows).to.have.lengthOf(EXPECTED_MIGRATION_COUNT);
      expect(rows[0].version).to.equal(1);
      expect(rows[EXPECTED_MIGRATION_COUNT - 1].version).to.equal(EXPECTED_MIGRATION_COUNT);
    });

    it("reports schema version equal to migration count", async function () {
      const runner = await dbManager.getMigrationRunner();
      const version = await runner.getCurrentVersion();
      expect(version).to.equal(EXPECTED_MIGRATION_COUNT);
    });

    it("reports zero pending migrations", async function () {
      const runner = await dbManager.getMigrationRunner();
      const status = await runner.getStatus();
      expect(status.pendingMigrations).to.equal(0);
    });
  });

  // ─── Idempotency ───────────────────────────────────────────────────────────

  describe("Idempotency", function () {
    it("running migrations again is a no-op", async function () {
      const runner = await dbManager.getMigrationRunner();
      const result = await runner.runMigrations();
      expect(result.success).to.equal(true);
      expect(result.migrationsApplied).to.equal(0);
    });

    it("migration count does not increase on re-run", async function () {
      const runner = await dbManager.getMigrationRunner();
      await runner.runMigrations();

      const rows = await dbManager.allAsync("SELECT COUNT(*) AS cnt FROM schema_migrations");
      expect(Number(rows[0].cnt)).to.equal(EXPECTED_MIGRATION_COUNT);
    });
  });

  // ─── Constraints ───────────────────────────────────────────────────────────

  describe("CHECK constraints (replaces ENUM types)", function () {
    it("rejects invalid account_type via CHECK constraint", async function () {
      try {
        await dbManager.runAsync(
          "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
          ["Bad", "invalid_type"]
        );
        expect.fail("Should have thrown a constraint error");
      } catch (err) {
        expect(err.message).to.match(/CHECK constraint/i);
      }
    });

    it("accepts valid account_type values: cash, credit, investment", async function () {
      for (const type of ["cash", "credit", "investment"]) {
        await dbManager.runAsync(
          "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
          [`Account-${type}`, type]
        );
      }
      const rows = await dbManager.allAsync("SELECT account_type FROM accounts ORDER BY account_type");
      expect(rows.map(r => r.account_type)).to.deep.equal(["cash", "credit", "investment"]);
    });

    it("rejects invalid frequency via CHECK constraint", async function () {
      try {
        await dbManager.runAsync(
          "INSERT INTO forecasts (category, amount, frequency) VALUES (?, ?, ?)",
          ["Test", 100, "invalid_freq"]
        );
        expect.fail("Should have thrown a constraint error");
      } catch (err) {
        expect(err.message).to.match(/CHECK constraint/i);
      }
    });

    it("accepts valid frequency values: monthly, quarterly, yearly, once", async function () {
      for (const freq of ["monthly", "quarterly", "yearly", "once"]) {
        await dbManager.runAsync(
          "INSERT INTO forecasts (category, amount, frequency) VALUES (?, ?, ?)",
          [`Cat-${freq}`, 100, freq]
        );
      }
      const rows = await dbManager.allAsync("SELECT frequency FROM forecasts ORDER BY frequency");
      const freqs = rows.map(r => r.frequency);
      expect(freqs).to.include.members(["monthly", "quarterly", "yearly", "once"]);
    });
  });

  // ─── Booleans ──────────────────────────────────────────────────────────────

  describe("Boolean storage (SQLite INTEGER 0/1)", function () {
    it("stores boolean true as integer 1", async function () {
      const rows = await dbManager.allAsync(
        "SELECT is_active FROM budget_rules WHERE name = '50/30/20 Rule'"
      );
      expect(rows).to.have.lengthOf(1);
      expect(rows[0].is_active).to.equal(1);
    });

    it("can insert and retrieve boolean 0 and 1", async function () {
      await dbManager.runAsync(
        "INSERT INTO scenarios (name, is_active, start_month) VALUES (?, ?, ?)",
        ["Inactive Scenario", 0, "2026-01"]
      );
      const rows = await dbManager.allAsync(
        "SELECT is_active FROM scenarios WHERE name = ?",
        ["Inactive Scenario"]
      );
      expect(rows[0].is_active).to.equal(0);
    });
  });

  // ─── Seeded data ───────────────────────────────────────────────────────────

  describe("Seeded data", function () {
    it("seeds the 50/30/20 budget rule", async function () {
      const rows = await dbManager.allAsync(
        "SELECT name, is_active FROM budget_rules WHERE name = '50/30/20 Rule'"
      );
      expect(rows).to.have.lengthOf(1);
      expect(rows[0].is_active).to.equal(1);
    });

    it("seeds rule categories for 50/30/20: Needs, Wants, Savings, Ignore", async function () {
      const rows = await dbManager.allAsync(`
        SELECT rc.name, rc.percentage
        FROM rule_categories rc
        JOIN budget_rules br ON rc.budget_rule_id = br.id
        WHERE br.name = '50/30/20 Rule'
        ORDER BY rc.display_order
      `);
      expect(rows).to.have.lengthOf(4);
      expect(rows[0].name).to.equal("Needs");
      expect(rows[0].percentage).to.equal(50);
      expect(rows[1].name).to.equal("Wants");
      expect(rows[1].percentage).to.equal(30);
      expect(rows[2].name).to.equal("Savings");
      expect(rows[2].percentage).to.equal(20);
      expect(rows[3].name).to.equal("Ignore");
    });

    it("seeds default user preferences", async function () {
      const rows = await dbManager.allAsync(
        "SELECT preference_key, preference_value FROM user_preferences ORDER BY preference_key"
      );
      const prefs = Object.fromEntries(rows.map(r => [r.preference_key, r.preference_value]));
      expect(prefs).to.have.property("onboarding_completed");
      expect(prefs).to.have.property("primary_focus");
      expect(prefs).to.have.property("default_landing_page");
    });
  });

  // ─── WAL mode ──────────────────────────────────────────────────────────────

  describe("WAL journal mode", function () {
    it("database uses WAL mode for crash safety", async function () {
      const rows = await dbManager.allAsync("PRAGMA journal_mode");
      expect(rows[0].journal_mode).to.equal("wal");
    });
  });

  // ─── Stats ─────────────────────────────────────────────────────────────────

  describe("DatabaseManager.getStats", function () {
    it("returns schemaVersion equal to migration count", async function () {
      const stats = await dbManager.getStats();
      expect(stats).to.have.property("schemaVersion");
      expect(stats.schemaVersion).to.equal(EXPECTED_MIGRATION_COUNT);
    });
  });
});
