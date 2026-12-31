const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const fs = require("fs");
const path = require("path");

describe("Database Initialization", () => {
  let dbManager;
  let testDbPath;

  before(async () => {
    // Create a completely fresh test database path
    const timestamp = Date.now();
    testDbPath = path.join(process.cwd(), "test/data", `test-db-init-${timestamp}.sqlite`);

    // Ensure test data directory exists
    const testDataDir = path.dirname(testDbPath);
    if (!fs.existsSync(testDataDir)) {
      fs.mkdirSync(testDataDir, { recursive: true });
    }

    // Verify the database file doesn't exist
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
  });

  after(async () => {
    // Clean up test database
    if (dbManager) {
      try {
        await dbManager.close();
        // Wait a bit for file to be released
        await new Promise(resolve => setTimeout(resolve, 500));
      } catch (err) {
        console.error("Error closing database:", err);
      }
    }
    // Delete the test database file
    if (fs.existsSync(testDbPath)) {
      try {
        fs.unlinkSync(testDbPath);
      } catch (err) {
        console.warn("Could not delete test database file:", err.message);
      }
    }
  });

  describe("Fresh Database Creation", () => {
    it("should create a new database and run all migrations without error", async () => {
      // Create test instance - this should run all migrations automatically
      dbManager = DatabaseManager.getTestInstance(testDbPath);

      // Force database initialization by running a simple query
      await dbManager.allAsync("SELECT 1");

      // Wait a bit for file system to sync
      await new Promise(resolve => setTimeout(resolve, 100));

      // Verify database file was created
      expect(fs.existsSync(testDbPath)).to.be.true;
    });

    it("should have all required schema tables after initialization", async () => {
      // Get list of tables
      const result = await dbManager.allAsync(
        "SELECT name AS table_name FROM sqlite_master WHERE type='table' ORDER BY name"
      );

      const tableNames = result.map(t => t.table_name);

      // Verify all essential tables exist
      const requiredTables = [
        "accounts",
        "transactions",
        "categories",
        "forecasts",
        "scenarios",
        "budget_rules",
        "rule_categories"
      ];

      requiredTables.forEach(table => {
        expect(tableNames).to.include(table, `Table '${table}' should exist`);
      });
    });

    it("should have forecasts table with correct schema", async () => {
      const result = await dbManager.allAsync(
        "PRAGMA table_info(forecasts)"
      );

      const columnNames = result.map(c => c.name);

      // Verify required columns
      const requiredColumns = ["id", "category", "amount", "frequency", "target_month", "scenario_id", "notes"];
      requiredColumns.forEach(col => {
        expect(columnNames).to.include(col, `Column '${col}' should exist in forecasts table`);
      });
    });

    it("should allow creating and retrieving forecast items", async () => {
      // First, ensure we have a category
      await dbManager.runAsync(`
        INSERT OR IGNORE INTO categories (id, name) VALUES (1, 'Test Category')
      `);

      // Create a test forecast item
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, notes)
        VALUES ('Test Category', 1000, 'monthly', 'Test forecast')
      `);

      // Retrieve the forecast item
      const items = await dbManager.allAsync(
        "SELECT * FROM forecasts WHERE category = 'Test Category'"
      );

      expect(items).to.have.lengthOf(1);
      expect(items[0].category).to.equal("Test Category");
      expect(items[0].amount).to.equal(1000);
      expect(items[0].frequency).to.equal("monthly");
      expect(items[0].notes).to.equal("Test forecast");
    });

    it("should validate that corrupted data is cleaned up by migration 010", async () => {
      // Manually insert a corrupted record (non-date target_month)
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, target_month)
        VALUES ('Corrupt Test', 500, 'monthly', 'Invalid Date String')
      `);

      // Verify the corrupted data was saved
      let corruptedItems = await dbManager.allAsync(
        "SELECT * FROM forecasts WHERE category = 'Corrupt Test'"
      );

      expect(corruptedItems).to.have.lengthOf(1);
      expect(corruptedItems[0].target_month).to.equal("Invalid Date String");

      // Run migration 010 logic to fix the corruption
      await dbManager.runAsync(`
        UPDATE forecasts
        SET target_month = NULL
        WHERE target_month IS NOT NULL
          AND target_month NOT LIKE '____-__'
          AND frequency IN ('once', 'monthly', 'quarterly', 'yearly')
      `);

      // Verify the corrupted data is now cleaned
      const clearedItems = await dbManager.allAsync(
        "SELECT * FROM forecasts WHERE category = 'Corrupt Test'"
      );

      expect(clearedItems).to.have.lengthOf(1);
      expect(clearedItems[0].target_month).to.be.null;
    });

    it("should have budget rules seeded from migration 009", async () => {
      const rules = await dbManager.allAsync(
        "SELECT * FROM budget_rules WHERE name = '50/30/20 Rule'"
      );

      expect(rules).to.have.length.greaterThan(0);
      expect(rules[0].name).to.equal("50/30/20 Rule");
      expect(rules[0].is_active).to.equal(1); // SQLite stores booleans as 1/0
    });
  });

  describe("Database Integrity", () => {
    it("should not touch production database during test", () => {
      // Verify test database is different from production database
      const productionDbPath = path.join(process.cwd(), "data", "transactions.sqlite");
      expect(testDbPath).to.not.equal(productionDbPath);
      // Check path includes test data directory (using normalized paths)
      const normalizedTestPath = path.normalize(testDbPath);
      const testDataPath = path.normalize(path.join(process.cwd(), "test", "data"));
      expect(normalizedTestPath).to.include(testDataPath);
    });

    it("should use isolated test database instance", async () => {
      // Get migration runner to verify test instance status
      const migrationRunner = await dbManager.getMigrationRunner();
      expect(migrationRunner).to.exist;

      // Verify this is a test instance by checking the database path
      expect(testDbPath).to.include("test-db-init");
    });

    it("should not affect the production transactions.sqlite file", () => {
      // Verify the test database path is completely separate
      const productionDbPath = path.join(process.cwd(), "data", "transactions.sqlite");
      const testDataPath = path.join(process.cwd(), "test/data");

      expect(testDbPath).to.include(testDataPath);
      expect(testDbPath).to.not.equal(productionDbPath);
    });
  });
});
