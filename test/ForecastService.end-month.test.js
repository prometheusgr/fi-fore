/**
 * Unit tests for forecast end_month functionality
 *
 * Tests that forecasts with end_month are correctly filtered:
 * - Monthly forecasts stop appearing after end_month
 * - Quarterly forecasts respect end_month boundary
 * - Yearly forecasts stop after end_month
 * - Forecasts without end_month continue indefinitely
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - End Month Functionality", () => {
  let dbManager;
  let services;
  let forecastService;

  before(async () => {
    const dbPath = getTestDatabasePath("forecast-end-month");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    services = createTestServices(dbManager);
    forecastService = services.forecastService;
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Clean up forecasts before each test
    const allForecasts = await forecastService.getAllForecastItems();
    for (const forecast of allForecasts) {
      await forecastService.deleteForecastItem(forecast.id);
    }
  });

  describe("Monthly forecast with end_month", () => {
    it("should appear in months within the date range (inclusive)", async () => {
      // Create monthly forecast from 2026-01 to 2026-03
      const forecast = await forecastService.createForecastItem(
        { category: "Test Monthly", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" } // end_month
      );

      expect(forecast.end_month).to.equal("2026-03");

      // Should appear in January (start month)
      const janForecast = await forecastService.getMonthlyForecast("2026-01");
      const janItems = [...janForecast.income.items, ...janForecast.expenses.items];
      expect(janItems.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in February (middle)
      const febForecast = await forecastService.getMonthlyForecast("2026-02");
      const febItems = [...febForecast.income.items, ...febForecast.expenses.items];
      expect(febItems.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in March (end month - inclusive)
      const marForecast = await forecastService.getMonthlyForecast("2026-03");
      const marItems = [...marForecast.income.items, ...marForecast.expenses.items];
      expect(marItems.some(i => i.id === forecast.id)).to.be.true;
    });

    it("should NOT appear after end_month", async () => {
      // Create monthly forecast from 2026-01 to 2026-03
      const forecast = await forecastService.createForecastItem(
        { category: "Test Monthly End", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" }
      );

      // Should NOT appear in April (after end)
      const aprForecast = await forecastService.getMonthlyForecast("2026-04");
      const aprItems = [...aprForecast.income.items, ...aprForecast.expenses.items];
      expect(aprItems.some(i => i.id === forecast.id)).to.be.false;

      // Should NOT appear in May
      const mayForecast = await forecastService.getMonthlyForecast("2026-05");
      const mayItems = [...mayForecast.income.items, ...mayForecast.expenses.items];
      expect(mayItems.some(i => i.id === forecast.id)).to.be.false;
    });

    it("should NOT appear before target_month", async () => {
      // Create monthly forecast from 2026-03 to 2026-06
      const forecast = await forecastService.createForecastItem(
        { category: "Test Monthly Start", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-03", forecast_type: "transaction", account_type: "cash", end_month: "2026-06" }
      );

      // Should NOT appear in January (before start)
      const janForecast = await forecastService.getMonthlyForecast("2026-01");
      const janItems = [...janForecast.income.items, ...janForecast.expenses.items];
      expect(janItems.some(i => i.id === forecast.id)).to.be.false;

      // Should NOT appear in February (before start)
      const febForecast = await forecastService.getMonthlyForecast("2026-02");
      const febItems = [...febForecast.income.items, ...febForecast.expenses.items];
      expect(febItems.some(i => i.id === forecast.id)).to.be.false;
    });
  });

  describe("Monthly forecast without end_month (indefinite)", () => {
    it("should continue appearing indefinitely", async () => {
      // Create monthly forecast with no end_month
      const forecast = await forecastService.createForecastItem(
        { category: "Test Monthly Indefinite", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash" }
        // No end_month
      );

      expect(forecast.end_month).to.be.null;

      // Should appear far in the future
      const futureForecast = await forecastService.getMonthlyForecast("2030-12");
      const futureItems = [...futureForecast.income.items, ...futureForecast.expenses.items];
      expect(futureItems.some(i => i.id === forecast.id)).to.be.true;
    });
  });

  describe("Quarterly forecast with end_month", () => {
    it("should appear in correct quarters within date range", async () => {
      // Create quarterly forecast starting 2026-01, ending 2026-10
      const forecast = await forecastService.createForecastItem(
        { category: "Test Quarterly", amount: -300, frequency: "quarterly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-10" }
      );

      // Should appear in January (Q1)
      const janForecast = await forecastService.getMonthlyForecast("2026-01");
      const janItems = [...janForecast.income.items, ...janForecast.expenses.items];
      expect(janItems.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in April (Q2)
      const aprForecast = await forecastService.getMonthlyForecast("2026-04");
      const aprItems = [...aprForecast.income.items, ...aprForecast.expenses.items];
      expect(aprItems.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in July (Q3)
      const julForecast = await forecastService.getMonthlyForecast("2026-07");
      const julItems = [...julForecast.income.items, ...julForecast.expenses.items];
      expect(julItems.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in October (Q4, within end_month)
      const octForecast = await forecastService.getMonthlyForecast("2026-10");
      const octItems = [...octForecast.income.items, ...octForecast.expenses.items];
      expect(octItems.some(i => i.id === forecast.id)).to.be.true;
    });

    it("should NOT appear in quarters after end_month", async () => {
      // Create quarterly forecast starting 2026-01, ending 2026-06
      const forecast = await forecastService.createForecastItem(
        { category: "Test Quarterly End", amount: -300, frequency: "quarterly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-06" }
      );

      // Should NOT appear in July (Q3, after end)
      const julForecast = await forecastService.getMonthlyForecast("2026-07");
      const julItems = [...julForecast.income.items, ...julForecast.expenses.items];
      expect(julItems.some(i => i.id === forecast.id)).to.be.false;

      // Should NOT appear in October (Q4, after end)
      const octForecast = await forecastService.getMonthlyForecast("2026-10");
      const octItems = [...octForecast.income.items, ...octForecast.expenses.items];
      expect(octItems.some(i => i.id === forecast.id)).to.be.false;
    });
  });

  describe("Yearly forecast with end_month", () => {
    it("should appear in correct years within date range", async () => {
      // Create yearly forecast in August, from 2026 to 2028
      const forecast = await forecastService.createForecastItem(
        { category: "Test Yearly", amount: -1200, frequency: "yearly", notes: "Test notes", target_month: "2026-08", forecast_type: "transaction", account_type: "cash", end_month: "2028-12" }
      );

      // Should appear in August 2026
      const aug26Forecast = await forecastService.getMonthlyForecast("2026-08");
      const aug26Items = [...aug26Forecast.income.items, ...aug26Forecast.expenses.items];
      expect(aug26Items.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in August 2027
      const aug27Forecast = await forecastService.getMonthlyForecast("2027-08");
      const aug27Items = [...aug27Forecast.income.items, ...aug27Forecast.expenses.items];
      expect(aug27Items.some(i => i.id === forecast.id)).to.be.true;

      // Should appear in August 2028 (within end_month)
      const aug28Forecast = await forecastService.getMonthlyForecast("2028-08");
      const aug28Items = [...aug28Forecast.income.items, ...aug28Forecast.expenses.items];
      expect(aug28Items.some(i => i.id === forecast.id)).to.be.true;
    });

    it("should NOT appear in years after end_month", async () => {
      // Create yearly forecast in August, ending 2027-12
      const forecast = await forecastService.createForecastItem(
        { category: "Test Yearly End", amount: -1200, frequency: "yearly", notes: "Test notes", target_month: "2026-08", forecast_type: "transaction", account_type: "cash", end_month: "2027-12" }
      );

      // Should NOT appear in August 2028 (after end)
      const aug28Forecast = await forecastService.getMonthlyForecast("2028-08");
      const aug28Items = [...aug28Forecast.income.items, ...aug28Forecast.expenses.items];
      expect(aug28Items.some(i => i.id === forecast.id)).to.be.false;

      // Should NOT appear in August 2029
      const aug29Forecast = await forecastService.getMonthlyForecast("2029-08");
      const aug29Items = [...aug29Forecast.income.items, ...aug29Forecast.expenses.items];
      expect(aug29Items.some(i => i.id === forecast.id)).to.be.false;
    });
  });

  describe("Validation", () => {
    it("should reject end_month before target_month", async () => {
      try {
        await forecastService.createForecastItem(
          { category: "Test Invalid", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-06", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" } // end before start - invalid!
        );
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error.message).to.include("End month must be on or after the start month");
      }
    });

    it("should allow end_month equal to target_month", async () => {
      // This creates a forecast for exactly one month
      const forecast = await forecastService.createForecastItem(
        { category: "Test Single Month", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-03", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" } // Same as start - valid (single month)
      );

      expect(forecast.end_month).to.equal("2026-03");

      // Should appear in March
      const marForecast = await forecastService.getMonthlyForecast("2026-03");
      const marItems = [...marForecast.income.items, ...marForecast.expenses.items];
      expect(marItems.some(i => i.id === forecast.id)).to.be.true;

      // Should NOT appear in April
      const aprForecast = await forecastService.getMonthlyForecast("2026-04");
      const aprItems = [...aprForecast.income.items, ...aprForecast.expenses.items];
      expect(aprItems.some(i => i.id === forecast.id)).to.be.false;
    });
  });

  describe("Update forecast end_month", () => {
    it("should be able to add end_month to existing forecast", async () => {
      // Create forecast without end_month
      const forecast = await forecastService.createForecastItem(
        { category: "Test Update", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash" }
      );

      expect(forecast.end_month).to.be.null;

      // Update to add end_month
      const updated = await forecastService.updateForecastItem(
        forecast.id, { category: forecast.category, amount: forecast.amount, frequency: forecast.frequency, notes: forecast.notes, target_month: forecast.target_month, forecast_type: forecast.forecast_type, account_type: forecast.account_type, end_month: "2026-06" } // Add end_month
      );

      expect(updated.end_month).to.equal("2026-06");

      // Should NOT appear in July after update
      const julForecast = await forecastService.getMonthlyForecast("2026-07");
      const julItems = [...julForecast.income.items, ...julForecast.expenses.items];
      expect(julItems.some(i => i.id === forecast.id)).to.be.false;
    });

    it("should be able to remove end_month from existing forecast", async () => {
      // Create forecast with end_month
      const forecast = await forecastService.createForecastItem(
        { category: "Test Remove End", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" }
      );

      expect(forecast.end_month).to.equal("2026-03");

      // Update to remove end_month (pass undefined)
      const updated = await forecastService.updateForecastItem(
        forecast.id, { category: forecast.category, amount: forecast.amount, frequency: forecast.frequency, notes: forecast.notes, target_month: forecast.target_month, forecast_type: forecast.forecast_type, account_type: forecast.account_type } // Remove end_month
      );

      expect(updated.end_month).to.be.null;

      // Should now appear in April (after removing end_month)
      const aprForecast = await forecastService.getMonthlyForecast("2026-04");
      const aprItems = [...aprForecast.income.items, ...aprForecast.expenses.items];
      expect(aprItems.some(i => i.id === forecast.id)).to.be.true;
    });
  });

  describe("Forecast Projection with end_month", () => {
    it("should include forecasts only within their date range in projections", async () => {
      // Create monthly forecast from 2026-01 to 2026-03
      await forecastService.createForecastItem(
        { category: "Test Projection", amount: -100, frequency: "monthly", notes: "Test notes", target_month: "2026-01", forecast_type: "transaction", account_type: "cash", end_month: "2026-03" }
      );

      // Get projection for 6 months starting from 2026-01
      const projection = await forecastService.getForecastProjection(
        6,
        "2026-01",
        false // don't include scenarios
      );

      // Find the category forecast
      const categoryForecast = projection.categoryForecasts.find(
        cf => cf.category === "Test Projection"
      );

      expect(categoryForecast).to.exist;

      // Should have amounts for Jan, Feb, Mar
      expect(categoryForecast.monthlyAmounts["2026-01"]).to.equal(-100);
      expect(categoryForecast.monthlyAmounts["2026-02"]).to.equal(-100);
      expect(categoryForecast.monthlyAmounts["2026-03"]).to.equal(-100);

      // Should NOT have amounts for Apr, May, Jun (or they should be 0/undefined)
      const aprAmount = categoryForecast.monthlyAmounts["2026-04"];
      const mayAmount = categoryForecast.monthlyAmounts["2026-05"];
      const junAmount = categoryForecast.monthlyAmounts["2026-06"];

      expect(aprAmount === undefined || aprAmount === 0).to.be.true;
      expect(mayAmount === undefined || mayAmount === 0).to.be.true;
      expect(junAmount === undefined || junAmount === 0).to.be.true;
    });
  });
});
