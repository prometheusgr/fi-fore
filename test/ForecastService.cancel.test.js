/**
 * Unit tests for ForecastService forecast cancellation feature
 * Tests the ability to cancel forecasts for specific months or permanently
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - Forecast Cancellation Feature", () => {
  let service;
  let repository;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance
    const testDbPath = getTestDatabasePath("forecast-cancel");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.forecastService;
    repository = testServices.forecastRepo;

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up test data after each test
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  describe("cancelForecast - single month cancellation", () => {
    it("should create a cancellation record for a single month", async () => {
      // Create a recurring forecast
      const forecast = await service.createForecastItem(
        { category: "Utilities", amount: -150, frequency: "monthly", notes: "Monthly utility bill" },
      );

      // Cancel for January only
      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-01",
        false,
        "Utilities included in rent this month",
      );

      expect(cancellation).to.exist;
      expect(cancellation.forecast_id).to.equal(forecast.id);
      expect(cancellation.cancelled_month).to.equal("2025-01");
      expect(cancellation.is_permanent).to.equal(0);
      expect(cancellation.reason).to.equal(
        "Utilities included in rent this month",
      );
    });

    it("should not affect the original forecast", async () => {
      const forecast = await service.createForecastItem(
        { category: "Rent", amount: -1200, frequency: "monthly", notes: "Monthly rent payment", target_month: "2025-01" },
      );

      await service.cancelForecast(
        forecast.id,
        "2025-02",
        false,
        "Staying elsewhere this month",
      );

      // Verify the forecast is unchanged
      const updatedForecast = await repository.getById(forecast.id);
      expect(updatedForecast.amount).to.equal(-1200);
      expect(updatedForecast.frequency).to.equal("monthly");
      expect(updatedForecast.notes).to.equal("Monthly rent payment");
    });

    it("should prevent duplicate cancellations for the same month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Insurance", amount: -200, frequency: "monthly" },
      );

      // First cancellation should succeed
      await service.cancelForecast(forecast.id, "2025-01", false);

      // Second cancellation for the same month should fail
      try {
        await service.cancelForecast(forecast.id, "2025-01", false);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("already cancelled");
      }
    });

    it("should allow cancellations for different months", async () => {
      const forecast = await service.createForecastItem(
        { category: "Subscription", amount: -50, frequency: "monthly" },
      );

      // Cancel January
      await service.cancelForecast(forecast.id, "2025-01", false);
      // Cancel March
      await service.cancelForecast(forecast.id, "2025-03", false);

      // Both cancellations should exist
      const cancellations = await service.getCancellationsByForecast(
        forecast.id,
      );
      expect(cancellations).to.have.lengthOf(2);
      expect(cancellations.map((c) => c.cancelled_month)).to.have.members([
        "2025-01",
        "2025-03",
      ]);
    });
  });

  describe("cancelForecast - permanent cancellation", () => {
    it("should create a permanent cancellation record", async () => {
      const forecast = await service.createForecastItem(
        { category: "Project Income", amount: 1500, frequency: "monthly", notes: "Contract project income" },
      );

      // Permanently cancel from March onwards
      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-03",
        true,
        "Project cancelled",
      );

      expect(cancellation.is_permanent).to.equal(1);
      expect(cancellation.cancelled_month).to.equal("2025-03");
      expect(cancellation.reason).to.equal("Project cancelled");
    });

    it("should affect all future months from the cancelled month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Gym Membership", amount: -80, frequency: "monthly" },
      );

      // Permanently cancel from February
      await service.cancelForecast(forecast.id, "2025-02", true);

      // Check if cancelled for various future months
      const isCancelledFeb = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      const isCancelledMar = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-03",
      );
      const isCancelledDec = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-12",
      );
      const isCancelledJan = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-01",
      );

      expect(isCancelledFeb).to.be.true;
      expect(isCancelledMar).to.be.true;
      expect(isCancelledDec).to.be.true;
      expect(isCancelledJan).to.be.false; // Before cancellation month
    });

    it("should not allow permanent cancellation if already cancelled", async () => {
      const forecast = await service.createForecastItem(
        { category: "Service", amount: -100, frequency: "monthly" },
      );

      // First permanent cancellation
      await service.cancelForecast(forecast.id, "2025-02", true);

      // Attempt to cancel again
      try {
        await service.cancelForecast(forecast.id, "2025-02", true);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("already cancelled");
      }
    });
  });

  describe("cancelForecast - one-time forecasts", () => {
    it("should cancel a one-time forecast", async () => {
      const forecast = await service.createForecastItem(
        { category: "Tax Refund", amount: 2000, frequency: "once", notes: "Expected tax refund", target_month: "2025-04" },
      );

      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-04",
        false,
        "Refund denied",
      );

      expect(cancellation.forecast_id).to.equal(forecast.id);
      expect(cancellation.cancelled_month).to.equal("2025-04");
    });

    it("should handle quarterly and yearly forecasts", async () => {
      const quarterlyForecast = await service.createForecastItem(
        { category: "Quarterly Bonus", amount: 3000, frequency: "quarterly", notes: "Quarterly performance bonus", target_month: "2025-01" },
      );

      const yearlyForecast = await service.createForecastItem(
        { category: "Annual Review", amount: 5000, frequency: "yearly", notes: "Annual salary review", target_month: "2025-06" },
      );

      // Cancel quarterly for Q2
      const quarterlyCancellation = await service.cancelForecast(
        quarterlyForecast.id,
        "2025-04",
        false,
        "Bonus cancelled this quarter",
      );

      // Cancel yearly
      const yearlyCancellation = await service.cancelForecast(
        yearlyForecast.id,
        "2025-06",
        false,
        "No review this year",
      );

      expect(quarterlyCancellation.cancelled_month).to.equal("2025-04");
      expect(yearlyCancellation.cancelled_month).to.equal("2025-06");
    });
  });

  describe("cancelForecast - validation", () => {
    it("should reject invalid forecast ID", async () => {
      try {
        await service.cancelForecast(99999, "2025-01", false);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("not found");
      }
    });

    it("should reject invalid month format", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      try {
        await service.cancelForecast(forecast.id, "2025/01", false);
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("Invalid month format");
      }
    });

    it("should allow cancellation without a reason", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-01",
        false,
      );

      expect(cancellation.reason).to.be.null;
    });
  });

  describe("getCancellationsByForecast", () => {
    it("should return all cancellations for a forecast", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      await service.cancelForecast(forecast.id, "2025-01", false, "Reason 1");
      await service.cancelForecast(forecast.id, "2025-02", false, "Reason 2");
      await service.cancelForecast(forecast.id, "2025-03", false, "Reason 3");

      const cancellations = await service.getCancellationsByForecast(
        forecast.id,
      );

      expect(cancellations).to.have.lengthOf(3);
      expect(cancellations[0].cancelled_month).to.equal("2025-03"); // Sorted DESC
      expect(cancellations[1].cancelled_month).to.equal("2025-02");
      expect(cancellations[2].cancelled_month).to.equal("2025-01");
    });

    it("should return empty array for forecast with no cancellations", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      const cancellations = await service.getCancellationsByForecast(
        forecast.id,
      );

      expect(cancellations).to.be.an("array").that.is.empty;
    });
  });

  describe("getCancellationsForMonth", () => {
    it("should return single-month cancellations for a specific month", async () => {
      const forecast1 = await service.createForecastItem(
        { category: "Test1", amount: -100, frequency: "monthly" },
      );
      const forecast2 = await service.createForecastItem(
        { category: "Test2", amount: -200, frequency: "monthly" },
      );

      await service.cancelForecast(forecast1.id, "2025-02", false);
      await service.cancelForecast(forecast2.id, "2025-02", false);

      const cancellations = await service.getCancellationsForMonth("2025-02");

      expect(cancellations).to.have.lengthOf(2);
      const forecastIds = cancellations.map((c) => c.forecast_id);
      expect(forecastIds).to.include(forecast1.id);
      expect(forecastIds).to.include(forecast2.id);
    });

    it("should include permanent cancellations affecting the month", async () => {
      const forecast1 = await service.createForecastItem(
        { category: "Test1", amount: -100, frequency: "monthly" },
      );
      const forecast2 = await service.createForecastItem(
        { category: "Test2", amount: -200, frequency: "monthly" },
      );

      // Permanent from January
      await service.cancelForecast(forecast1.id, "2025-01", true);
      // Single month in February
      await service.cancelForecast(forecast2.id, "2025-02", false);

      // Check February - should include both
      const cancellationsFeb =
        await service.getCancellationsForMonth("2025-02");
      expect(cancellationsFeb).to.have.lengthOf(2);

      // Check March - should only include permanent one
      const cancellationsMar =
        await service.getCancellationsForMonth("2025-03");
      expect(cancellationsMar).to.have.lengthOf(1);
      expect(cancellationsMar[0].forecast_id).to.equal(forecast1.id);
      expect(cancellationsMar[0].is_permanent).to.equal(1);
    });
  });

  describe("isForecastCancelledForMonth", () => {
    it("should return true for cancelled months", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      await service.cancelForecast(forecast.id, "2025-02", false);

      const isCancelled = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      expect(isCancelled).to.be.true;
    });

    it("should return false for non-cancelled months", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      const isCancelled = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      expect(isCancelled).to.be.false;
    });

    it("should return true for months affected by permanent cancellation", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      await service.cancelForecast(forecast.id, "2025-02", true);

      const isCancelledFeb = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      const isCancelledMar = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-03",
      );
      const isCancelledJan = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-01",
      );

      expect(isCancelledFeb).to.be.true;
      expect(isCancelledMar).to.be.true;
      expect(isCancelledJan).to.be.false;
    });
  });

  describe("removeCancellation", () => {
    it("should remove a cancellation and allow forecast to appear again", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-02",
        false,
      );

      // Verify cancelled
      let isCancelled = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      expect(isCancelled).to.be.true;

      // Remove cancellation
      const removed = await service.removeCancellation(cancellation.id);
      expect(removed).to.be.true;

      // Verify not cancelled anymore
      isCancelled = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-02",
      );
      expect(isCancelled).to.be.false;
    });

    it("should remove permanent cancellations", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      const cancellation = await service.cancelForecast(
        forecast.id,
        "2025-02",
        true,
      );

      await service.removeCancellation(cancellation.id);

      // Verify future months are no longer cancelled
      const isCancelledMar = await service.isForecastCancelledForMonth(
        forecast.id,
        "2025-03",
      );
      expect(isCancelledMar).to.be.false;
    });
  });

  describe("Integration with ReconciliationService", () => {
    it("should filter out cancelled forecasts from unmatched forecasts", async () => {
      const reconciliationService = testServices.reconciliationService;

      // Create forecasts
      const forecast1 = await service.createForecastItem(
        { category: "Test1", amount: -100, frequency: "monthly" },
      );
      const forecast2 = await service.createForecastItem(
        { category: "Test2", amount: -200, frequency: "monthly" },
      );

      // Cancel one for the current month
      await service.cancelForecast(forecast1.id, "2025-02", false);

      // Get reconciliation data
      const reconciliation =
        await reconciliationService.getMonthlyReconciliation("2025-02");

      // forecast1 should not appear in unmatched forecasts
      const unmatchedIds = reconciliation.unmatched_forecasts.map(
        (f) => f.forecast_id,
      );
      expect(unmatchedIds).to.not.include(forecast1.id);
      expect(unmatchedIds).to.include(forecast2.id);
    });

    it("should filter permanent cancellations from future months", async () => {
      const reconciliationService = testServices.reconciliationService;

      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      // Permanently cancel from February
      await service.cancelForecast(forecast.id, "2025-02", true);

      // Check March reconciliation
      const reconciliation =
        await reconciliationService.getMonthlyReconciliation("2025-03");

      const unmatchedIds = reconciliation.unmatched_forecasts.map(
        (f) => f.forecast_id,
      );
      expect(unmatchedIds).to.not.include(forecast.id);
    });
  });
});
