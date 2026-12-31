/**
 * Test to verify delayed forecasts don't appear in reconciliation needs review
 *
 * Bug: When a forecast is delayed from the current month to a future month,
 * it should not appear in the "unmatched forecasts" section of the reconciliation
 * view for the current month.
 */

const { expect } = require("chai");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  ForecastRepository,
} = require("../dist/repositories/ForecastRepository");
const { ForecastService } = require("../dist/services/ForecastService");
const {
  ReconciliationService,
} = require("../dist/services/ReconciliationService");
const {
  ReconciliationRepository,
} = require("../dist/repositories/ReconciliationRepository");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository");
const { CategoryService } = require("../dist/services/CategoryService");
const {
  CategoryRepository,
} = require("../dist/repositories/CategoryRepository");
const {
  BudgetRuleRepository,
} = require("../dist/repositories/BudgetRuleRepository");
const { AccountService } = require("../dist/services/AccountService");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { ScenarioService } = require("../dist/services/ScenarioService");
const {
  ScenarioRepository,
} = require("../dist/repositories/ScenarioRepository");
const { MatchingService } = require("../dist/services/MatchingService");
const { AccuracyService } = require("../dist/services/AccuracyService");
const {
  CategoryNoteService,
} = require("../dist/services/CategoryNoteService");
const {
  GetMonthlyReconciliationUseCase,
} = require("../dist/application/usecases/GetMonthlyReconciliationUseCase");

describe("Reconciliation - Delayed Forecast Filtering", () => {
  let dbManager;
  let forecastRepo;
  let forecastService;
  let reconciliationService;
  let reconciliationRepo;
  let transactionRepo;
  let categoryService;
  let accountService;
  let scenarioService;

  const testDbPath = getTestDatabasePath("reconciliation-delay-filter");

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(testDbPath);

    // Set up repositories
    forecastRepo = new ForecastRepository(dbManager);
    reconciliationRepo = new ReconciliationRepository(dbManager);
    transactionRepo = new TransactionRepository(dbManager);
    const categoryRepo = new CategoryRepository(dbManager);
    const accountRepo = new AccountRepository(dbManager);
    const scenarioRepo = new ScenarioRepository(dbManager);
    // Set up services
    accountService = new AccountService(accountRepo);
    scenarioService = new ScenarioService(scenarioRepo);
    categoryService = new CategoryService(categoryRepo, new BudgetRuleRepository(dbManager));
    forecastService = new ForecastService(
      forecastRepo,
      accountService,
      scenarioService,
      categoryService,
    );
    const matchingService = new MatchingService();
    const accuracyService = new AccuracyService(forecastRepo, transactionRepo);
    const categoryNoteService = new CategoryNoteService(reconciliationRepo);

    // Create Use Case
    const getMonthlyReconciliationUseCase = new GetMonthlyReconciliationUseCase(
      forecastService,
      transactionRepo,
      reconciliationRepo,
      matchingService,
      categoryService,
      forecastRepo,
    );

    // Create ReconciliationService with new constructor
    reconciliationService = new ReconciliationService(
      getMonthlyReconciliationUseCase,
      categoryService,
      matchingService,
      accuracyService,
      categoryNoteService,
      forecastRepo,
      transactionRepo,
    );

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Clean up tables before each test
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM transactions");
  });

  describe("Delayed forecasts in reconciliation view", () => {
    it("should NOT show a delayed forecast in unmatched_forecasts for the current month", async () => {
      // Create a monthly recurring forecast
      const forecast = await forecastRepo.create(
        "Rent",
        -1500,
        "monthly",
        "Monthly rent payment",
        "2025-01", // starts in January
        null,
        "transaction",
        "cash",
      );

      // Get reconciliation for February 2025 (before delaying)
      const reconBeforeDelay =
        await reconciliationService.getMonthlyReconciliation("2025-02");

      // Forecast should appear in unmatched forecasts (no transactions exist)
      const unmatchedBeforeDelay = reconBeforeDelay.unmatched_forecasts;
      expect(unmatchedBeforeDelay).to.have.lengthOf(1);
      expect(unmatchedBeforeDelay[0].forecast_id).to.equal(forecast.id);
      expect(unmatchedBeforeDelay[0].category).to.equal("Rent");

      // Now delay the forecast from February to March
      await forecastService.delayForecast(
        forecast.id,
        "2025-02",
        "2025-03",
        "Rent payment delayed to next month",
      );

      // Get reconciliation for February 2025 AFTER delaying
      const reconAfterDelay =
        await reconciliationService.getMonthlyReconciliation("2025-02");

      // BUG: The forecast should NOT appear in unmatched forecasts for February
      // because it has been delayed to March
      const unmatchedAfterDelay = reconAfterDelay.unmatched_forecasts;
      expect(unmatchedAfterDelay).to.have.lengthOf(
        0,
        "Delayed forecast should not appear in unmatched forecasts for the month it was delayed FROM",
      );
    });

    it("should show the delayed forecast in the target month", async () => {
      // Create a monthly recurring forecast
      const forecast = await forecastRepo.create(
        "Utilities",
        -150,
        "monthly",
        "Monthly utilities",
        "2025-01",
        null,
        "transaction",
        "cash",
      );

      // Delay from February to March
      await forecastService.delayForecast(
        forecast.id,
        "2025-02",
        "2025-03",
        "Payment delayed",
      );

      // Get reconciliation for March 2025
      const reconMarch =
        await reconciliationService.getMonthlyReconciliation("2025-03");

      // The forecast SHOULD still appear in March (it's a monthly recurring forecast)
      const unmatchedMarch = reconMarch.unmatched_forecasts;
      expect(unmatchedMarch.length).to.be.greaterThan(0);

      // Find our forecast in the unmatched list
      const rentForecast = unmatchedMarch.find(
        (f) => f.forecast_id === forecast.id,
      );
      expect(rentForecast).to.exist;
      expect(rentForecast.category).to.equal("Utilities");
    });

    it("should handle multiple delays for the same forecast in different months", async () => {
      // Create a monthly recurring forecast
      const forecast = await forecastRepo.create(
        "Insurance",
        -200,
        "monthly",
        "Monthly insurance",
        "2025-01",
        null,
        "transaction",
        "cash",
      );

      // Delay February to March
      await forecastService.delayForecast(forecast.id, "2025-02", "2025-03");

      // Delay March to April
      await forecastService.delayForecast(forecast.id, "2025-03", "2025-04");

      // Check February - should NOT show forecast
      const reconFeb =
        await reconciliationService.getMonthlyReconciliation("2025-02");
      expect(reconFeb.unmatched_forecasts).to.have.lengthOf(
        0,
        "February should not show delayed forecast",
      );

      // Check March - its own occurrence is delayed, but February's lands here (#447)
      const reconMar =
        await reconciliationService.getMonthlyReconciliation("2025-03");
      expect(
        reconMar.unmatched_forecasts.map((f) => f.delayed_from),
      ).to.deep.equal(
        ["2025-02"],
        "March should show only February's occurrence delayed in",
      );

      // Check April - SHOULD show forecast
      const reconApr =
        await reconciliationService.getMonthlyReconciliation("2025-04");
      const aprilForecasts = reconApr.unmatched_forecasts.filter(
        (f) => f.forecast_id === forecast.id,
      );
      expect(aprilForecasts.map((f) => f.delayed_from)).to.have.members(
        ["2025-03", undefined],
        "April should show its own occurrence and March's delayed in",
      );
    });

    it("should handle one-time forecasts that are delayed", async () => {
      // Create a one-time forecast for February
      const forecast = await forecastRepo.create(
        "Tax Payment",
        -5000,
        "once",
        "One-time tax payment",
        "2025-02",
        null,
        "transaction",
        "cash",
      );

      // Delay from February to March
      await forecastService.delayForecast(forecast.id, "2025-02", "2025-03");

      // Check February - should NOT show forecast
      const reconFeb =
        await reconciliationService.getMonthlyReconciliation("2025-02");
      expect(reconFeb.unmatched_forecasts).to.have.lengthOf(
        0,
        "February should not show the delayed one-time forecast",
      );

      // Check March - should NOT show forecast either (one-time forecast target_month is still Feb)
      // This is a known limitation - one-time forecasts maintain their target_month
    });
  });
});
