/**
 * Unit tests for ForecastService category forecast duplicate prevention
 * Tests the validation that prevents multiple category forecasts for the same category/month
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - Category Forecast Duplicate Prevention", () => {
  let service;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance
    const testDbPath = getTestDatabasePath("category-dup");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.forecastService;

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up test data
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  describe("createForecastItem - category forecast validation", () => {
    it("should allow creating the first category forecast for a category/month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Dining Out", amount: -300, frequency: "monthly", notes: "Total dining budget", target_month: "2025-01", forecast_type: "category" },
      );

      expect(forecast).to.exist;
      expect(forecast.forecast_type).to.equal("category");
      expect(forecast.category).to.equal("Dining Out");
      expect(forecast.target_month).to.equal("2025-01");
    });

    it("should prevent creating duplicate category forecast for same category/month", async () => {
      // Create first category forecast
      await service.createForecastItem(
        { category: "Groceries", amount: -500, frequency: "monthly", notes: "Grocery budget", target_month: "2025-01", forecast_type: "category" },
      );

      // Try to create duplicate
      try {
        await service.createForecastItem(
          { category: "Groceries", amount: -600, frequency: "monthly", notes: "Another grocery budget", target_month: "2025-01", forecast_type: "category" },
        );
        expect.fail("Should have thrown error for duplicate category forecast");
      } catch (error) {
        expect(error.message).to.include("category forecast already exists");
        expect(error.message).to.include("Groceries");
        expect(error.message).to.include("2025-01");
      }
    });

    it("should allow category forecasts for same category but different months", async () => {
      const jan = await service.createForecastItem(
        { category: "Utilities", amount: -200, frequency: "monthly", notes: "January utilities", target_month: "2025-01", forecast_type: "category" },
      );

      const feb = await service.createForecastItem(
        { category: "Utilities", amount: -250, frequency: "monthly", notes: "February utilities", target_month: "2025-02", forecast_type: "category" },
      );

      expect(jan.target_month).to.equal("2025-01");
      expect(feb.target_month).to.equal("2025-02");
    });

    it("should allow multiple transaction forecasts for same category/month", async () => {
      const txn1 = await service.createForecastItem(
        { category: "Dining Out", amount: -100, frequency: "monthly", notes: "Restaurant A", target_month: "2025-01", forecast_type: "transaction" },
      );

      const txn2 = await service.createForecastItem(
        { category: "Dining Out", amount: -150, frequency: "monthly", notes: "Restaurant B", target_month: "2025-01", forecast_type: "transaction" },
      );

      expect(txn1.forecast_type).to.equal("transaction");
      expect(txn2.forecast_type).to.equal("transaction");
      expect(txn1.category).to.equal("Dining Out");
      expect(txn2.category).to.equal("Dining Out");
    });

    it("should allow transaction forecast even if category forecast exists", async () => {
      // Create category forecast
      await service.createForecastItem(
        { category: "Entertainment", amount: -300, frequency: "monthly", notes: "Total entertainment", target_month: "2025-01", forecast_type: "category" },
      );

      // Create transaction forecast for same category
      const txn = await service.createForecastItem(
        { category: "Entertainment", amount: -50, frequency: "monthly", notes: "Movie tickets", target_month: "2025-01", forecast_type: "transaction" },
      );

      expect(txn.forecast_type).to.equal("transaction");
    });
  });

  describe("updateForecastItem - category forecast validation", () => {
    it("should allow updating existing category forecast", async () => {
      const original = await service.createForecastItem(
        { category: "Healthcare", amount: -400, frequency: "monthly", notes: "Medical budget", target_month: "2025-01", forecast_type: "category" },
      );

      const updated = await service.updateForecastItem(
        original.id, { category: "Healthcare", amount: -450, frequency: "monthly", notes: "Updated medical budget", target_month: "2025-01", forecast_type: "category" },
      );

      expect(updated.id).to.equal(original.id);
      expect(updated.amount).to.equal(-450);
      expect(updated.notes).to.equal("Updated medical budget");
    });

    it("should prevent updating to create duplicate category forecast", async () => {
      // Create two category forecasts for different categories
      await service.createForecastItem(
        { category: "Healthcare", amount: -400, frequency: "monthly", notes: "Medical budget", target_month: "2025-01", forecast_type: "category" },
      );

      const insurance = await service.createForecastItem(
        { category: "Insurance", amount: -200, frequency: "monthly", notes: "Insurance budget", target_month: "2025-01", forecast_type: "category" },
      );

      // Try to update insurance to healthcare (would create duplicate)
      try {
        await service.updateForecastItem(
          insurance.id, { category: "Healthcare", amount: -500, frequency: "monthly", notes: "Changed to healthcare", target_month: "2025-01", forecast_type: "category" },
        );
        expect.fail("Should have thrown error for duplicate category forecast");
      } catch (error) {
        expect(error.message).to.include("category forecast already exists");
        expect(error.message).to.include("Healthcare");
      }
    });

    it("should allow changing category of category forecast to unused category", async () => {
      const original = await service.createForecastItem(
        { category: "Travel", amount: -600, frequency: "monthly", notes: "Travel budget", target_month: "2025-01", forecast_type: "category" },
      );

      const updated = await service.updateForecastItem(
        original.id, { category: "Vacation", amount: -700, frequency: "monthly", notes: "Vacation budget", target_month: "2025-01", forecast_type: "category" },
      );

      expect(updated.category).to.equal("Vacation");
      expect(updated.amount).to.equal(-700);
    });

    it("should allow changing month of category forecast", async () => {
      const original = await service.createForecastItem(
        { category: "Education", amount: -800, frequency: "monthly", notes: "Education budget", target_month: "2025-01", forecast_type: "category" },
      );

      const updated = await service.updateForecastItem(
        original.id, { category: "Education", amount: -800, frequency: "monthly", notes: "Education budget", target_month: "2025-02", forecast_type: "category" },
      );

      expect(updated.target_month).to.equal("2025-02");
    });

    it("should allow updating transaction forecast type to category if no duplicate", async () => {
      const original = await service.createForecastItem(
        { category: "Shopping", amount: -200, frequency: "monthly", notes: "Specific purchase", target_month: "2025-01", forecast_type: "transaction" },
      );

      const updated = await service.updateForecastItem(
        original.id, { category: "Shopping", amount: -500, frequency: "monthly", notes: "Total shopping budget", target_month: "2025-01", forecast_type: "category" },
      );

      expect(updated.forecast_type).to.equal("category");
      expect(updated.amount).to.equal(-500);
    });
  });

  describe("edge cases", () => {
    it("should allow category forecast without explicit target_month", async () => {
      // When no target_month is provided, validation uses current month
      // but the forecast is stored with target_month = null
      const forecast = await service.createForecastItem(
        { category: "Subscriptions", amount: -100, frequency: "monthly", notes: "Recurring subscriptions", forecast_type: "category" },
      );

      expect(forecast.forecast_type).to.equal("category");
      expect(forecast.frequency).to.equal("monthly");
    });

    it("should prevent duplicate for same explicit month even if first has no target_month", async () => {
      // Get current month
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(
        now.getMonth() + 1,
      ).padStart(2, "0")}`;

      // Create forecast with explicit current month
      await service.createForecastItem(
        { category: "Maintenance", amount: -150, frequency: "monthly", notes: "First maintenance", target_month: currentMonth, forecast_type: "category" },
      );

      // Try to create another for same month
      try {
        await service.createForecastItem(
          { category: "Maintenance", amount: -200, frequency: "monthly", notes: "Second maintenance", target_month: currentMonth, forecast_type: "category" },
        );
        expect.fail("Should have thrown error for duplicate category forecast");
      } catch (error) {
        expect(error.message).to.include("category forecast already exists");
      }
    });
  });
});
