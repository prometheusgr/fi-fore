/**
 * Unit tests for ForecastService forecast_type feature
 * Tests the ability to distinguish between transaction-specific and category-level forecasts
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - Forecast Type Feature", () => {
  let service;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance
    const testDbPath = getTestDatabasePath("forecast-type");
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

  describe("forecast_type validation", () => {
    it("should accept 'transaction' as valid forecast_type", async () => {
      const forecast = await service.createForecastItem(
        { category: "Groceries", amount: -150, frequency: "monthly", notes: "Weekly grocery shopping", forecast_type: "transaction" },
      );

      expect(forecast).to.exist;
      expect(forecast.forecast_type).to.equal("transaction");
      expect(forecast.category).to.equal("Groceries");
      expect(forecast.amount).to.equal(-150);
    });

    it("should accept 'category' as valid forecast_type", async () => {
      const forecast = await service.createForecastItem(
        { category: "Dining Out", amount: -300, frequency: "monthly", notes: "Total dining out budget", forecast_type: "category" },
      );

      expect(forecast).to.exist;
      expect(forecast.forecast_type).to.equal("category");
      expect(forecast.category).to.equal("Dining Out");
      expect(forecast.amount).to.equal(-300);
    });

    it("should default to 'transaction' when forecast_type is not provided", async () => {
      const forecast = await service.createForecastItem({ category: "Gas", amount: -100, frequency: "monthly" });

      expect(forecast.forecast_type).to.equal("transaction");
    });

    it("should reject invalid forecast_type values", async () => {
      try {
        await service.createForecastItem(
          { category: "Utilities", amount: -150, frequency: "monthly", forecast_type: "invalid" },
        );
        expect.fail("Should have thrown error for invalid forecast_type");
      } catch (error) {
        expect(error.message).to.include("Invalid forecast_type");
        expect(error.message).to.include("'transaction' or 'category'");
      }
    });

    it("should reject null forecast_type values", async () => {
      try {
        await service.createForecastItem(
          { category: "Utilities", amount: -150, frequency: "monthly", forecast_type: null },
        );
        expect.fail("Should have thrown error for null forecast_type");
      } catch (error) {
        expect(error.message).to.exist;
      }
    });
  });

  describe("transaction vs category forecast behavior", () => {
    it("should allow multiple transaction forecasts for same category", async () => {
      // Transaction-type forecasts can be for individual payments
      const forecast1 = await service.createForecastItem(
        { category: "Groceries", amount: -50, frequency: "monthly", notes: "Whole Foods visit", forecast_type: "transaction" },
      );

      const forecast2 = await service.createForecastItem(
        { category: "Groceries", amount: -75, frequency: "monthly", notes: "Costco visit", forecast_type: "transaction" },
      );

      expect(forecast1.id).to.not.equal(forecast2.id);
      expect(forecast1.category).to.equal("Groceries");
      expect(forecast2.category).to.equal("Groceries");
      expect(forecast1.forecast_type).to.equal("transaction");
      expect(forecast2.forecast_type).to.equal("transaction");
    });

    it("should allow category forecast as aggregate budget for category", async () => {
      // Category-type forecasts represent total spending target for entire category
      const categoryBudget = await service.createForecastItem(
        { category: "Dining Out", amount: -500, frequency: "monthly", notes: "Total monthly dining out budget", forecast_type: "category" },
      );

      expect(categoryBudget.forecast_type).to.equal("category");
      expect(categoryBudget.notes).to.include("budget");
    });

    it("should allow both types for same category", async () => {
      // Can have category-level budget AND transaction-level forecasts
      await service.createForecastItem(
        { category: "Entertainment", amount: -200, frequency: "monthly", notes: "Total entertainment budget", forecast_type: "category" },
      );

      await service.createForecastItem(
        { category: "Entertainment", amount: -20, frequency: "monthly", notes: "Monthly movie tickets", forecast_type: "transaction" },
      );

      await service.createForecastItem(
        { category: "Entertainment", amount: -80, frequency: "monthly", notes: "Occasional concert", forecast_type: "transaction" },
      );

      const allForecasts = await service.getAllForecastItems();
      const entertainmentForecasts = allForecasts.filter(
        (f) => f.category === "Entertainment",
      );

      expect(entertainmentForecasts.length).to.equal(3);
      expect(entertainmentForecasts[0].forecast_type).to.equal("category");
      expect(entertainmentForecasts[1].forecast_type).to.equal("transaction");
      expect(entertainmentForecasts[2].forecast_type).to.equal("transaction");
    });
  });

  describe("update forecast_type", () => {
    it("should allow updating forecast_type on existing forecast", async () => {
      const originalForecast = await service.createForecastItem(
        { category: "Coffee", amount: -50, frequency: "monthly", notes: "Coffee spending", forecast_type: "transaction" },
      );

      expect(originalForecast.forecast_type).to.equal("transaction");

      const updatedForecast = await service.updateForecastItem(
        originalForecast.id, { category: "Coffee", amount: -50, frequency: "monthly", notes: "Coffee spending (now category)", forecast_type: "category" },
      );

      expect(updatedForecast.forecast_type).to.equal("category");
    });

    it("should validate forecast_type during update", async () => {
      const forecast = await service.createForecastItem(
        { category: "Internet", amount: -80, frequency: "monthly", forecast_type: "transaction" },
      );

      try {
        await service.updateForecastItem(
          forecast.id, { category: "Internet", amount: -80, frequency: "monthly", forecast_type: "invalid_type" },
        );
        expect.fail("Should have thrown error for invalid forecast_type");
      } catch (error) {
        expect(error.message).to.include("Invalid forecast_type");
      }
    });

    it("should preserve forecast_type if not updated", async () => {
      const forecast = await service.createForecastItem(
        { category: "Phone", amount: -100, frequency: "monthly", notes: "Phone bill", forecast_type: "category" },
      );

      const updated = await service.updateForecastItem(
        forecast.id, { category: "Phone", amount: -120, frequency: "monthly", notes: "Updated phone bill" },
      );

      // When forecast_type is not provided, should default to 'transaction'
      expect(updated.forecast_type).to.equal("transaction");
    });
  });

  describe("forecast retrieval with type filtering", () => {
    beforeEach(async () => {
      // Create mixed forecast types
      await service.createForecastItem(
        { category: "Groceries", amount: -150, frequency: "monthly", notes: "Grocery budget", forecast_type: "category" },
      );

      await service.createForecastItem(
        { category: "Groceries", amount: -75, frequency: "monthly", notes: "Whole Foods", forecast_type: "transaction" },
      );

      await service.createForecastItem(
        { category: "Gas", amount: -80, frequency: "monthly", notes: "Monthly gas", forecast_type: "transaction" },
      );

      await service.createForecastItem(
        { category: "Utilities", amount: -200, frequency: "monthly", notes: "Utility budget", forecast_type: "category" },
      );
    });

    it("should retrieve all forecasts", async () => {
      const allForecasts = await service.getAllForecastItems();

      expect(allForecasts.length).to.equal(4);
    });

    it("should have correct forecast_type on retrieved items", async () => {
      const allForecasts = await service.getAllForecastItems();

      const categories = allForecasts.filter(
        (f) => f.forecast_type === "category",
      );
      const transactions = allForecasts.filter(
        (f) => f.forecast_type === "transaction",
      );

      expect(categories.length).to.equal(2);
      expect(transactions.length).to.equal(2);

      const categoryNames = categories.map((f) => f.category);
      expect(categoryNames).to.include("Groceries");
      expect(categoryNames).to.include("Utilities");

      const transactionCategories = transactions.map((f) => f.category);
      expect(transactionCategories).to.include("Groceries");
      expect(transactionCategories).to.include("Gas");
    });

    it("should retrieve individual forecast with correct type", async () => {
      const allForecasts = await service.getAllForecastItems();
      const categoryForecast = allForecasts.find(
        (f) => f.forecast_type === "category" && f.category === "Groceries",
      );

      const retrieved = await service.getForecastItem(categoryForecast.id);

      expect(retrieved.forecast_type).to.equal("category");
      expect(retrieved.category).to.equal("Groceries");
    });
  });

  describe("one-time forecasts with forecast_type", () => {
    it("should support one-time transaction-type forecasts", async () => {
      const forecast = await service.createForecastItem(
        { category: "Car Repair", amount: -800, frequency: "once", notes: "Expected transmission repair", target_month: "2025-02", forecast_type: "transaction" },
      );

      expect(forecast.forecast_type).to.equal("transaction");
      expect(forecast.target_month).to.equal("2025-02");
      expect(forecast.frequency).to.equal("once");
    });

    it("should support one-time category-type forecasts", async () => {
      const forecast = await service.createForecastItem(
        { category: "Home Improvement", amount: -2000, frequency: "once", notes: "Kitchen renovation budget", target_month: "2025-Q2", forecast_type: "category" },
      );

      expect(forecast.forecast_type).to.equal("category");
      expect(forecast.target_month).to.equal("2025-Q2");
    });
  });

  describe("frequency variations with forecast_type", () => {
    it("should support quarterly forecast_type with transaction type", async () => {
      const forecast = await service.createForecastItem(
        { category: "Dental Checkup", amount: -200, frequency: "quarterly", notes: "Regular dental cleaning", forecast_type: "transaction" },
      );

      expect(forecast.forecast_type).to.equal("transaction");
      expect(forecast.frequency).to.equal("quarterly");
    });

    it("should support yearly category-type forecasts", async () => {
      const forecast = await service.createForecastItem(
        { category: "Car Insurance", amount: -1200, frequency: "yearly", notes: "Annual car insurance premium", target_month: "2025-01", forecast_type: "category" },
      );

      expect(forecast.forecast_type).to.equal("category");
      expect(forecast.frequency).to.equal("yearly");
    });
  });
});
