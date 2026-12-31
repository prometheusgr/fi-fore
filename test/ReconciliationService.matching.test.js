const { expect } = require("chai");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ReconciliationService - Matching Improvements", () => {
  let service;
  let dbManager;
  let testDbPath;
  let testServices;

  before(async () => {
    // Setup test database
    testDbPath = getTestDatabasePath("matching");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    await dbManager.waitUntilReady();

    // Create service instances with proper database injection
    testServices = createTestServices(dbManager);
    service = testServices.reconciliationService;

    // Setup test data
    await dbManager.runAsync("DELETE FROM reconciliation_matches WHERE id > 0");
    await dbManager.runAsync("DELETE FROM transactions WHERE id > 0");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");

    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Expenses', NULL),
      (2, 'Housing', 1),
      (3, 'Mortgages', 2)
    `);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
    // Clean up test database file
    try {
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }
      // Also clean up WAL file if it exists
      const walPath = testDbPath + ".wal";
      if (fs.existsSync(walPath)) {
        fs.unlinkSync(walPath);
      }
    } catch (err) {
      console.error("Error cleaning up test database:", err);
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches WHERE id > 0");
    await dbManager.runAsync("DELETE FROM transactions WHERE id > 0");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
  });

  describe("Duplicate Match Prevention", () => {
    it("should not suggest already-matched forecasts", async () => {
      // Insert forecast and two transactions
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Housing', -2000, 'monthly', '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Contoso Mortgage', -2000, 'Housing'),
        (2, '2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Fabrikam Home Loans', -2000, 'Housing')
      `);

      // Manually match forecast to transaction 1
      await dbManager.runAsync(`
        INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, match_confidence)
        VALUES (1, 1, 'manual', 100)
      `);

      // Generate suggestions - should NOT suggest forecast 1 again
      const suggestions = await service.generateMatchSuggestions("2025-01");

      const badSuggestion = suggestions.find((s) => s.forecast_item_id === 1);
      expect(badSuggestion).to.be.undefined;
    });

    it("should not suggest already-matched transactions", async () => {
      // Insert two forecasts and one transaction
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Housing', -2000, 'monthly', '2025-01'),
        (2, 'Housing', -2000, 'monthly', '2025-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Contoso Mortgage', -2000, 'Housing')
      `);

      // Match transaction to forecast 1
      await dbManager.runAsync(`
        INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, match_confidence)
        VALUES (1, 1, 'manual', 100)
      `);

      // Generate suggestions - should NOT suggest transaction 1 for forecast 2
      const suggestions = await service.generateMatchSuggestions("2025-01");

      const badSuggestion = suggestions.find(
        (s) => s.forecast_item_id === 2 && s.transaction_id === 1,
      );
      expect(badSuggestion).to.be.undefined;
    });
  });
});
