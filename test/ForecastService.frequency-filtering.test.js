/**
 * Unit tests for ForecastService frequency filtering
 * Tests the fix for yearly and quarterly forecasts appearing in wrong months
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - Frequency Filtering (Bug Fix)", () => {
  let service;
  let repository;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance
    const testDbPath = getTestDatabasePath("forecast-frequency");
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
    // Clean up test data
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios");
  });

  describe("Yearly forecasts - Bug Fix", () => {
    it("should show yearly forecast only in the correct month each year", async () => {
      // Create a yearly forecast in November
      await repository.create(
        "Insurance",
        -1200,
        "yearly",
        "Annual insurance premium",
        "2025-11",
        undefined,
        "transaction",
      );

      // November 2025 - should show the forecast
      const novForecast = await service.getMonthlyForecast("2025-11");
      const novYearly = novForecast.expenses.items.find(
        (i) => i.category === "Insurance",
      );
      expect(novYearly).to.exist;
      expect(novYearly.frequency).to.equal("yearly");

      // December 2025 - should NOT show the forecast (BUG was showing it)
      const decForecast = await service.getMonthlyForecast("2025-12");
      const decYearly = decForecast.expenses.items.find(
        (i) => i.category === "Insurance",
      );
      expect(decYearly).to.not.exist;

      // January 2025 - should NOT show (before start month)
      const janForecast = await service.getMonthlyForecast("2025-01");
      const janYearly = janForecast.expenses.items.find(
        (i) => i.category === "Insurance",
      );
      expect(janYearly).to.not.exist;

      // November 2026 - should show the forecast (one year later)
      const nov2026Forecast = await service.getMonthlyForecast("2026-11");
      const nov2026Yearly = nov2026Forecast.expenses.items.find(
        (i) => i.category === "Insurance",
      );
      expect(nov2026Yearly).to.exist;
      expect(nov2026Yearly.frequency).to.equal("yearly");

      // December 2026 - should NOT show (one month after yearly date)
      const dec2026Forecast = await service.getMonthlyForecast("2026-12");
      const dec2026Yearly = dec2026Forecast.expenses.items.find(
        (i) => i.category === "Insurance",
      );
      expect(dec2026Yearly).to.not.exist;
    });

    it("should show multiple yearly forecasts in different months", async () => {
      // Create multiple yearly forecasts in different months
      await repository.create(
        "Car Insurance",
        -800,
        "yearly",
        "Annual car insurance",
        "2025-03",
        undefined,
        "transaction",
      );

      await repository.create(
        "Home Insurance",
        -1500,
        "yearly",
        "Annual home insurance",
        "2025-08",
        undefined,
        "transaction",
      );

      // March 2025 - should show car insurance
      const marForecast = await service.getMonthlyForecast("2025-03");
      const marCar = marForecast.expenses.items.find(
        (i) => i.category === "Car Insurance",
      );
      const marHome = marForecast.expenses.items.find(
        (i) => i.category === "Home Insurance",
      );
      expect(marCar).to.exist;
      expect(marHome).to.not.exist;

      // August 2025 - should show home insurance
      const augForecast = await service.getMonthlyForecast("2025-08");
      const augCar = augForecast.expenses.items.find(
        (i) => i.category === "Car Insurance",
      );
      const augHome = augForecast.expenses.items.find(
        (i) => i.category === "Home Insurance",
      );
      expect(augCar).to.not.exist;
      expect(augHome).to.exist;

      // Other months - should show neither
      const junForecast = await service.getMonthlyForecast("2025-06");
      expect(
        junForecast.expenses.items.find((i) => i.category === "Car Insurance"),
      ).to.not.exist;
      expect(
        junForecast.expenses.items.find((i) => i.category === "Home Insurance"),
      ).to.not.exist;
    });
  });

  describe("Quarterly forecasts - Bug Fix", () => {
    it("should show quarterly forecast only every 3 months", async () => {
      // Create a quarterly forecast starting in January
      await repository.create(
        "Dental Checkup",
        -200,
        "quarterly",
        "Quarterly dental cleaning",
        "2025-01",
        undefined,
        "transaction",
      );

      // Should show in Jan, Apr, Jul, Oct (every 3 months)
      const janForecast = await service.getMonthlyForecast("2025-01");
      expect(
        janForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.exist;

      // February - should NOT show
      const febForecast = await service.getMonthlyForecast("2025-02");
      expect(
        febForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.not.exist;

      // March - should NOT show
      const marForecast = await service.getMonthlyForecast("2025-03");
      expect(
        marForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.not.exist;

      // April - should show
      const aprForecast = await service.getMonthlyForecast("2025-04");
      expect(
        aprForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.exist;

      // July - should show
      const julForecast = await service.getMonthlyForecast("2025-07");
      expect(
        julForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.exist;

      // October - should show
      const octForecast = await service.getMonthlyForecast("2025-10");
      expect(
        octForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.exist;

      // November - should NOT show
      const novForecast = await service.getMonthlyForecast("2025-11");
      expect(
        novForecast.expenses.items.find((i) => i.category === "Dental Checkup"),
      ).to.not.exist;
    });

    it("should handle quarterly forecasts starting in different months", async () => {
      // Starting in February - should appear in Feb, May, Aug, Nov
      await repository.create(
        "Quarterly Report",
        -500,
        "quarterly",
        "Quarterly business review",
        "2025-02",
        undefined,
        "transaction",
      );

      // February - should show
      const febForecast = await service.getMonthlyForecast("2025-02");
      expect(
        febForecast.expenses.items.find(
          (i) => i.category === "Quarterly Report",
        ),
      ).to.exist;

      // May - should show (3 months later)
      const mayForecast = await service.getMonthlyForecast("2025-05");
      expect(
        mayForecast.expenses.items.find(
          (i) => i.category === "Quarterly Report",
        ),
      ).to.exist;

      // June - should NOT show
      const junForecast = await service.getMonthlyForecast("2025-06");
      expect(
        junForecast.expenses.items.find(
          (i) => i.category === "Quarterly Report",
        ),
      ).to.not.exist;

      // August - should show (6 months later)
      const augForecast = await service.getMonthlyForecast("2025-08");
      expect(
        augForecast.expenses.items.find(
          (i) => i.category === "Quarterly Report",
        ),
      ).to.exist;
    });
  });

  describe("Monthly forecasts - should not be affected by fix", () => {
    it("should show monthly forecast in every month", async () => {
      // Create a monthly forecast
      await repository.create(
        "Groceries",
        -300,
        "monthly",
        "Weekly grocery shopping",
        "2025-01",
        undefined,
        "transaction",
      );

      // Should show in all months
      for (let month = 1; month <= 12; month++) {
        const monthStr = `2025-${String(month).padStart(2, "0")}`;
        const forecast = await service.getMonthlyForecast(monthStr);
        const grocery = forecast.expenses.items.find(
          (i) => i.category === "Groceries",
        );
        expect(grocery).to.exist;
        expect(grocery.frequency).to.equal("monthly");
      }
    });
  });

  describe("Once (one-time) forecasts - should not be affected by fix", () => {
    it("should show one-time forecast only in target month", async () => {
      // Create a one-time forecast
      await repository.create(
        "Car Repair",
        -800,
        "once",
        "Transmission repair",
        "2025-06",
        undefined,
        "transaction",
      );

      // Should only show in June
      const mayForecast = await service.getMonthlyForecast("2025-05");
      expect(
        mayForecast.expenses.items.find((i) => i.category === "Car Repair"),
      ).to.not.exist;

      const junForecast = await service.getMonthlyForecast("2025-06");
      expect(
        junForecast.expenses.items.find((i) => i.category === "Car Repair"),
      ).to.exist;

      const julForecast = await service.getMonthlyForecast("2025-07");
      expect(
        julForecast.expenses.items.find((i) => i.category === "Car Repair"),
      ).to.not.exist;
    });
  });

  describe("Mixed frequencies in same forecast set", () => {
    it("should correctly filter when multiple frequencies are used", async () => {
      // Create forecasts with different frequencies
      await repository.create(
        "Groceries",
        -300,
        "monthly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      await repository.create(
        "Dental",
        -200,
        "quarterly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      await repository.create(
        "Insurance",
        -1200,
        "yearly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      // January 2025 - should show all three
      const jan = await service.getMonthlyForecast("2025-01");
      expect(jan.expenses.items.find((i) => i.category === "Groceries")).to
        .exist;
      expect(jan.expenses.items.find((i) => i.category === "Dental")).to.exist;
      expect(jan.expenses.items.find((i) => i.category === "Insurance")).to
        .exist;

      // February - should show only Groceries
      const feb = await service.getMonthlyForecast("2025-02");
      expect(feb.expenses.items.find((i) => i.category === "Groceries")).to
        .exist;
      expect(feb.expenses.items.find((i) => i.category === "Dental")).to.not
        .exist;
      expect(feb.expenses.items.find((i) => i.category === "Insurance")).to.not
        .exist;

      // April - should show Groceries and Dental (3 months after Jan)
      const apr = await service.getMonthlyForecast("2025-04");
      expect(apr.expenses.items.find((i) => i.category === "Groceries")).to
        .exist;
      expect(apr.expenses.items.find((i) => i.category === "Dental")).to.exist;
      expect(apr.expenses.items.find((i) => i.category === "Insurance")).to.not
        .exist;
    });
  });

  describe("Monthly amounts for different frequencies", () => {
    it("should report correct monthly amounts based on frequency", async () => {
      await repository.create(
        "Monthly",
        -100,
        "monthly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      await repository.create(
        "Quarterly",
        -300,
        "quarterly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      await repository.create(
        "Yearly",
        -1200,
        "yearly",
        undefined,
        "2025-01",
        undefined,
        "transaction",
      );

      // January - all items show full amounts
      const jan = await service.getMonthlyForecast("2025-01");
      const monthly = jan.expenses.items.find((i) => i.category === "Monthly");
      const quarterly = jan.expenses.items.find(
        (i) => i.category === "Quarterly",
      );
      const yearly = jan.expenses.items.find((i) => i.category === "Yearly");

      expect(monthly.amount).to.equal(-100);
      expect(quarterly.amount).to.equal(-300);
      expect(yearly.amount).to.equal(-1200);

      // Total should include all
      expect(jan.expenses.total).to.equal(-1600);
    });
  });
});
