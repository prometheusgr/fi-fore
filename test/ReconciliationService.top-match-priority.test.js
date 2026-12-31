const { expect } = require("chai");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ReconciliationService - Top Match Priority", () => {
  let service;
  let dbManager;
  let testDbPath;
  let testServices;

  before(async () => {
    // Setup test database
    testDbPath = getTestDatabasePath("top-match-priority");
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

    // Create category hierarchy
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Expenses', NULL),
      (2, 'Home & Garden', 1),
      (3, 'Pool Maintenance', 2)
    `);

    // Create accounts for testing account type filtering
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Credit Card', 'credit'),
      (3, 'Investment Account', 'investment')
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

  describe("High Confidence Match Selection", () => {
    it("should return the 3-star match as top suggestion for Blue Lagoon Pools forecast", async () => {
      // Create a forecast for Blue Lagoon Pools - $165
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools')
      `);

      // Create multiple transaction candidates
      // Transaction 1: Perfect match - same category, very close amount, matching description
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Transaction 2: Poor match - different category, different amount
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (2, '2026-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Random Store', -50.00, 'Home & Garden')
      `);

      // Transaction 3: Moderate match - same parent category, different amount
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (3, '2026-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Garden Center', -75.00, 'Home & Garden')
      `);

      // Generate suggestions
      const suggestions = await service.generateMatchSuggestions("2026-01");

      // Filter suggestions for our forecast
      const forecastSuggestions = suggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      expect(forecastSuggestions.length).to.be.greaterThan(
        0,
        "Should have at least one suggestion for the forecast",
      );

      // The top suggestion should be the one with highest confidence
      const topSuggestion = forecastSuggestions[0];

      // Verify it's the perfect match (transaction 1)
      expect(topSuggestion.transaction_id).to.equal(
        1,
        "Top suggestion should be transaction 1 (Blue Lagoon Pools Service)",
      );

      // Verify it has high confidence under current normalization (89%+)
      expect(topSuggestion.confidence).to.be.at.least(
        89,
        "Top suggestion should have at least 89% confidence",
      );

      // Log for debugging
      console.log("\n=== Suggestions for Blue Lagoon Pools Forecast ===");
      forecastSuggestions.forEach((s) => {
        console.log(
          `  Transaction ${s.transaction_id}: ${s.transaction_description} - ${s.confidence}% confidence`,
        );
      });
      console.log("===\n");
    });

    it("should properly rank multiple forecasts by their top match confidence", async () => {
      // Create two forecasts
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools'),
        (2, 'Home & Garden', -100, 'monthly', '2026-01', 'Garden Supplies')
      `);

      // Create transactions
      // High confidence match for forecast 1
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Medium confidence match for forecast 2
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (2, '2026-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Hardware Store', -80.00, 'Home & Garden')
      `);

      // Generate suggestions
      const suggestions = await service.generateMatchSuggestions("2026-01");

      // Get suggestions for each forecast
      const forecast1Suggestions = suggestions.filter(
        (s) => s.forecast_item_id === 1,
      );
      const forecast2Suggestions = suggestions.filter(
        (s) => s.forecast_item_id === 2,
      );

      expect(forecast1Suggestions.length).to.be.greaterThan(0);
      expect(forecast2Suggestions.length).to.be.greaterThan(0);

      // Verify forecast 1's top match has higher confidence than forecast 2's top match
      const forecast1TopConfidence = forecast1Suggestions[0].confidence;
      const forecast2TopConfidence = forecast2Suggestions[0].confidence;

      expect(forecast1TopConfidence).to.be.greaterThan(
        forecast2TopConfidence,
        "Blue Lagoon Pools (exact match) should have higher confidence than Garden Supplies (partial match)",
      );
    });

    it("should handle targeted matches with low confidence correctly", async () => {
      // This test simulates the reported issue:
      // A 3-star match exists but a low-quality targeted match is being suggested instead

      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools')
      `);

      // Create a high-quality match
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Create a low-quality but same category match
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (2, '2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Unrelated Pool Item', -25.00, 'Pool Maintenance')
      `);

      const suggestions = await service.generateMatchSuggestions("2026-01");
      const forecastSuggestions = suggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      // First suggestion should be the high-confidence one
      expect(forecastSuggestions[0].transaction_id).to.equal(1);
      expect(forecastSuggestions[0].confidence).to.be.at.least(89);

      // Second suggestion should be the low-confidence one
      if (forecastSuggestions.length > 1) {
        expect(forecastSuggestions[1].transaction_id).to.equal(2);
        expect(forecastSuggestions[1].confidence).to.be.lessThan(90);
      }
    });
  });

  describe("Description Matching with Category Match", () => {
    it("should give high confidence when description + category + amount all match", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools monthly service')
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service Jan', -165.00, 'Pool Maintenance')
      `);

      const suggestions = await service.generateMatchSuggestions("2026-01");
      const forecastSuggestions = suggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      expect(forecastSuggestions.length).to.be.greaterThan(0);
      const topMatch = forecastSuggestions[0];

      // Should have very high confidence due to:
      // - Same category (+50)
      // - Very similar amount (+40)
      // - Same sign (+10)
      // - Similar description (+25)
      // Total: 125 normalized to 100
      // Under current normalization, top-tier matches land at 89%+
      expect(topMatch.confidence).to.be.at.least(89);
      expect(topMatch.reason).to.include("same category");
      expect(topMatch.reason).to.include("very similar amount");
    });
  });

  describe("Account Type Filtering", () => {
    it("should only suggest matches for forecasts and transactions with matching account types", async () => {
      // Create a cash forecast
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes, account_type) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools', 'cash')
      `);

      // Create a cash transaction (should match)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Create a credit transaction (should NOT match due to different account type)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (2, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Generate suggestions for cash only
      const cashSuggestions = await service.generateMatchSuggestions(
        "2026-01",
        ["cash"],
      );

      const forecast1Suggestions = cashSuggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      // Should only suggest transaction 1 (cash), not transaction 2 (credit)
      expect(forecast1Suggestions.length).to.equal(1);
      expect(forecast1Suggestions[0].transaction_id).to.equal(1);

      // Generate suggestions for credit only
      const creditSuggestions = await service.generateMatchSuggestions(
        "2026-01",
        ["credit"],
      );

      const forecast1CreditSuggestions = creditSuggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      // Should have no suggestions because forecast is cash, not credit
      expect(forecast1CreditSuggestions.length).to.equal(0);
    });

    it("should prevent low-quality cross-account-type matches from appearing as top suggestions", async () => {
      // This reproduces the actual bug: a 3-star match exists but a low targeted match shows up
      // Create a cash forecast
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month, notes, account_type) VALUES
        (1, 'Pool Maintenance', -165, 'monthly', '2026-01', 'Blue Lagoon Pools', 'cash')
      `);

      // Create perfect cash match (3-star)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Blue Lagoon Pools Service', -165.00, 'Pool Maintenance')
      `);

      // Create poor credit match (would be low quality but same category)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (2, '2026-01-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Pool Store', -50.00, 'Pool Maintenance')
      `);

      // When filtering by cash, should only see the perfect cash match
      const cashSuggestions = await service.generateMatchSuggestions(
        "2026-01",
        ["cash"],
      );
      const forecastCashSuggestions = cashSuggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      expect(forecastCashSuggestions.length).to.equal(1);
      expect(forecastCashSuggestions[0].transaction_id).to.equal(1);
      expect(forecastCashSuggestions[0].confidence).to.be.at.least(89);

      // When including all account types, should still prioritize the better match
      const allSuggestions = await service.generateMatchSuggestions("2026-01", [
        "cash",
        "credit",
        "investment",
      ]);
      const forecastAllSuggestions = allSuggestions.filter(
        (s) => s.forecast_item_id === 1,
      );

      // Top suggestion should still be transaction 1 (the perfect cash match)
      expect(forecastAllSuggestions[0].transaction_id).to.equal(1);
      expect(forecastAllSuggestions[0].confidence).to.be.at.least(89);
    });
  });
});
