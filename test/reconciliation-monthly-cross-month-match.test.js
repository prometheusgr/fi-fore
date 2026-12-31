/**
 * Unit tests for Monthly Forecast Cross-Month Matching Edge Case
 * 
 * Tests the scenario where a monthly forecast in month X is matched to a transaction
 * from month X-1 (e.g., a charge on the 31st of the previous month).
 * 
 * Expected behavior: After matching, the forecast should NOT appear in month X's
 * reconciliation view since it has been matched to a transaction from month X-1.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Monthly Forecast Cross-Month Matching", () => {
  let service;
  let dbManager;
  let reconciliationRepo;
  let testServices;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("monthly-cross-month-match");
    dbManager = DatabaseManager.getTestInstance(testDbPath);

    // Create all services with proper database injection
    testServices = createTestServices(dbManager);
    service = testServices.reconciliationService;
    reconciliationRepo = testServices.reconciliationRepo;

    // Wait for database to initialize
    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");

    // Set up test categories
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Expenses', NULL),
      (2, 'Subscriptions', 1),
      (3, 'Utilities', 1)
    `);

    // Set up test accounts
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Credit Card', 'credit')
    `);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up test data after each test
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
  });

  describe("Edge case: Monthly charge on 31st vs 1st", () => {
    it("should remove monthly forecast from Feb view after matching to Jan 31st transaction", async () => {
      // Setup: Create a monthly forecast starting in January
      // This forecast should appear in both January and February
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Subscriptions', -50, 'monthly', '2026-01')
      `);

      // Create transactions for both months:
      // - One on Jan 1st (matched in January view)
      // - One on Jan 31st (should be matched in February view)
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Subscription Service - Jan 1st', -50, 'Subscriptions'),
        (2, '2026-01-31', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Subscription Service - Jan 31st', -50, 'Subscriptions')
      `);

      // Step 1: Verify February reconciliation shows the forecast as unmatched
      const febBeforeMatch = await service.getMonthlyReconciliation("2026-02");
      
      // The forecast should appear in February (monthly forecasts appear every month)
      const febForecast = febBeforeMatch.forecast_items.find(f => f.forecast_id === 1);
      expect(febForecast, "Forecast should exist in February before matching").to.exist;
      expect(febForecast.is_matched, "Forecast should be unmatched initially").to.be.false;
      
      // Should be in unmatched forecasts
      const febUnmatched = febBeforeMatch.unmatched_forecasts.find(f => f.forecast_id === 1);
      expect(febUnmatched, "Forecast should be in unmatched forecasts").to.exist;

      // Step 2: User matches the February forecast occurrence to the Jan 31st transaction
      // This simulates the user selecting the Jan 31st transaction in the February reconciliation view
      await reconciliationRepo.createMatch(
        1, // forecast_item_id
        2, // transaction_id (Jan 31st transaction)
        "manual",
        100,
        "Matching Feb forecast to Jan 31st transaction",
        "2026-02" // forecast_month: this match is for the February instance
      );

      // Step 3: Verify February reconciliation NO LONGER shows this forecast
      const febAfterMatch = await service.getMonthlyReconciliation("2026-02");
      
      // The forecast should NOT appear in February's unmatched forecasts
      // because it's been matched to a transaction from January
      const febUnmatchedAfter = febAfterMatch.unmatched_forecasts.find(f => f.forecast_id === 1);
      expect(febUnmatchedAfter, "Forecast should NOT be in February unmatched forecasts after matching to Jan transaction").to.not.exist;
      
      // If the forecast appears in forecast_items at all for February, it should be marked as matched
      const febForecastAfter = febAfterMatch.forecast_items.find(f => f.forecast_id === 1);
      if (febForecastAfter) {
        expect(febForecastAfter.is_matched, "If forecast appears in Feb, it should be marked as matched").to.be.true;
        expect(febForecastAfter.transaction_id, "Should be linked to Jan 31st transaction").to.equal(2);
      }

      // Step 4: Verify January reconciliation does NOT show the match
      // This is correct behavior: the match was created for February's forecast instance,
      // so it shouldn't appear in January's view
      const janAfterMatch = await service.getMonthlyReconciliation("2026-01");
      const janTransaction = janAfterMatch.transactions.find(t => t.transaction_id === 2);
      expect(janTransaction.is_matched, "Jan 31st transaction reads as matched in its own month (#1461)").to.be.true;
      expect(janTransaction.matched_forecast_month, "and names the forecast month it matched to").to.equal("2026-02");
      expect(janAfterMatch.unmatched_transactions.find(t => t.transaction_id === 2), "not in Jan's needs-review list").to.not.exist;
      expect(janAfterMatch.forecast_items.find(f => f.forecast_id === 1).transaction_id, "Jan's own forecast stays unmatched by this transaction").to.not.equal(2);
    });

    it("keeps match rate and counts consistent for both months (#1461)", async () => {
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Subscriptions', -50, 'monthly', '2026-11')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-10-30', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Oct charge', -50, 'Subscriptions')
      `);
      await reconciliationRepo.createMatch(1, 1, "manual", 100, "Oct tx to Nov forecast", "2026-11");

      const oct = await service.getMonthlyReconciliation("2026-10");
      expect(oct.summary.matched_transactions).to.equal(1);
      expect(oct.summary.total_transactions).to.equal(1);
      expect(oct.unmatched_transactions).to.have.length(0);

      const nov = await service.getMonthlyReconciliation("2026-11");
      const novForecast = nov.forecast_items.find(f => f.forecast_id === 1);
      expect(novForecast.is_matched).to.be.true;
      expect(novForecast.transaction_id).to.equal(1);
      expect(nov.summary.matched_forecast_items).to.equal(1);
      expect(nov.summary.total_transactions).to.equal(0);
      expect(nov.transactions.find(t => t.transaction_id === 1)).to.not.exist;
    });

    it("should handle multiple monthly charges in different months", async () => {
      // Create a monthly forecast
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Utilities', -100, 'monthly', '2026-01')
      `);

      // Create transactions on different days
      await dbManager.runAsync(`
        INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (1, '2026-01-31', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Utility Bill - Jan 31', -100, 'Utilities'),
        (2, '2026-02-28', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Utility Bill - Feb 28', -100, 'Utilities')
      `);

      // Match Jan forecast to Jan 31st transaction
      await reconciliationRepo.createMatch(1, 1, "manual", 100, "Jan match", "2026-01");

      // Check January reconciliation
      const janResult = await service.getMonthlyReconciliation("2026-01");
      const janForecast = janResult.forecast_items.find(f => f.forecast_id === 1);
      expect(janForecast.is_matched).to.be.true;
      expect(janForecast.transaction_id).to.equal(1);

      // Check February reconciliation - should still show forecast but as unmatched
      // (because this is a monthly forecast, it appears every month)
      const febResult = await service.getMonthlyReconciliation("2026-02");
      
      // The forecast should still appear in February because it's monthly
      const febForecast = febResult.forecast_items.find(f => f.forecast_id === 1);
      expect(febForecast, "Monthly forecast should appear in February").to.exist;
      
      // But it should be unmatched in February (Jan match shouldn't carry over)
      expect(febForecast.is_matched, "Forecast should be unmatched in February").to.be.false;
      
      // Should be in unmatched forecasts for February
      const febUnmatched = febResult.unmatched_forecasts.find(f => f.forecast_id === 1);
      expect(febUnmatched, "Forecast should be in February unmatched list").to.exist;
    });
  });

  describe("Monthly forecasts should appear in correct months", () => {
    it("should show monthly forecast in multiple months", async () => {
      // Create a monthly forecast starting in January
      await dbManager.runAsync(`
        INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES
        (1, 'Subscriptions', -25, 'monthly', '2026-01')
      `);

      // Check it appears in January
      const janResult = await service.getMonthlyReconciliation("2026-01");
      const janForecast = janResult.forecast_items.find(f => f.forecast_id === 1);
      expect(janForecast, "Should appear in January").to.exist;

      // Check it appears in February
      const febResult = await service.getMonthlyReconciliation("2026-02");
      const febForecast = febResult.forecast_items.find(f => f.forecast_id === 1);
      expect(febForecast, "Should appear in February").to.exist;

      // Check it appears in March
      const marResult = await service.getMonthlyReconciliation("2026-03");
      const marForecast = marResult.forecast_items.find(f => f.forecast_id === 1);
      expect(marForecast, "Should appear in March").to.exist;
    });
  });
});
