/**
 * Unit tests for ForecastService forecast delay feature
 * Tests the ability to delay forecasts from one month to another
 */

const { expect } = require("chai");
const { scoreMatch } = require("../dist/services/matchScore");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - Forecast Delay Feature", () => {
  let service;
  let repository;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance
    const testDbPath = getTestDatabasePath("forecast-delay");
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
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  describe("delayForecast - recurring forecasts", () => {
    it("should create a delay record for a recurring forecast", async () => {
      // Create a recurring forecast
      const forecast = await service.createForecastItem(
        { category: "Utilities", amount: -150, frequency: "monthly", notes: "Monthly utility bill" },
      );

      // Delay from January to February
      const result = await service.delayForecast(
        forecast.id,
        "2025-01",
        "2025-02",
        "Bill delayed by provider",
      );

      expect(result.delay).to.exist;
      expect(result.delay.forecast_id).to.equal(forecast.id);
      expect(result.delay.from_month).to.equal("2025-01");
      expect(result.delay.to_month).to.equal("2025-02");
      expect(result.delay.reason).to.equal("Bill delayed by provider");
      expect(result.forecast.frequency).to.equal("monthly");
    });

    it("should not modify target_month for recurring forecasts", async () => {
      const forecast = await service.createForecastItem(
        { category: "Rent", amount: -1200, frequency: "monthly", notes: "Monthly rent payment", target_month: "2025-01" },
      );

      await service.delayForecast(
        forecast.id,
        "2025-01",
        "2025-02",
        "Delayed rent payment",
      );

      // Verify the forecast still has the same target_month
      const updatedForecast = await repository.getById(forecast.id);
      expect(updatedForecast.target_month).to.equal("2025-01");
    });

    it("should allow multiple delays for different months", async () => {
      const forecast = await service.createForecastItem(
        { category: "Insurance", amount: -200, frequency: "monthly" },
      );

      // Delay January to February
      await service.delayForecast(forecast.id, "2025-01", "2025-02");
      // Delay March to April
      await service.delayForecast(forecast.id, "2025-03", "2025-04");

      const delays = await repository.getDelaysByForecast(forecast.id);
      expect(delays).to.have.lengthOf(2);
      expect(delays.map((d) => d.from_month)).to.include("2025-01", "2025-03");
    });
  });

  describe("delayForecast - one-time forecasts", () => {
    it("should update target_month for one-time forecasts", async () => {
      const forecast = await service.createForecastItem(
        { category: "Annual Fee", amount: -500, frequency: "once", notes: "Annual subscription", target_month: "2025-03", scenario_id: null },
      );

      const result = await service.delayForecast(
        forecast.id,
        "2025-03",
        "2025-04",
        "Postponed payment",
      );

      expect(result.delay).to.exist;
      expect(result.forecast.target_month).to.equal("2025-04");
      expect(result.forecast.notes).to.equal("Annual subscription");
      expect(result.delay.reason).to.equal("Postponed payment");
    });

    it("leaves the transaction matching text and its match score unchanged (#2495)", async () => {
      const forecast = await service.createForecastItem(
        { category: "Conference Fee", amount: -750, frequency: "once", notes: "Important conference", target_month: "2025-06", scenario_id: null },
      );

      await service.delayForecast(
        forecast.id,
        "2025-06",
        "2025-07",
        "Schedule conflict",
      );

      const updatedForecast = await repository.getById(forecast.id);
      expect(updatedForecast.notes).to.equal("Important conference");
      const score = (item) =>
        scoreMatch(
          { category: "Conference Fee", forecasted_amount: item.amount, notes: item.notes },
          { category: "Conference Fee", amount: -750, description: "Important conference payment" },
          [],
        ).confidence;
      expect(score(updatedForecast)).to.equal(score(forecast));
    });

    it("keeps the account type and end month of a delayed one-time forecast", async () => {
      const forecast = await service.createForecastItem(
        { category: "Card Annual Fee", amount: -95, frequency: "once", target_month: "2025-03", forecast_type: "transaction", account_type: "credit", end_month: "2025-12" },
      );

      await service.delayForecast(forecast.id, "2025-03", "2025-04");

      const updatedForecast = await repository.getById(forecast.id);
      expect(updatedForecast.account_type).to.equal("credit");
      expect(updatedForecast.end_month).to.equal("2025-12");
    });
  });

  describe("delayForecast - validation", () => {
    it("should reject delay to same or earlier month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      try {
        await service.delayForecast(forecast.id, "2025-03", "2025-03");
        expect.fail("Should have thrown error for same month");
      } catch (error) {
        expect(error.message).to.include("after the source month");
      }

      try {
        await service.delayForecast(forecast.id, "2025-03", "2025-02");
        expect.fail("Should have thrown error for earlier month");
      } catch (error) {
        expect(error.message).to.include("after the source month");
      }
    });

    it("should reject duplicate delay for same month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      await service.delayForecast(forecast.id, "2025-01", "2025-02");

      try {
        await service.delayForecast(forecast.id, "2025-01", "2025-03");
        expect.fail("Should have thrown error for duplicate delay");
      } catch (error) {
        expect(error.message).to.include("already delayed");
        expect(error.statusCode).to.equal(409);
      }
    });

    const expectRejectedFromMonth = async (forecastId, fromMonth, toMonth) => {
      try {
        await service.delayForecast(forecastId, fromMonth, toMonth);
        expect.fail("Should have rejected a delay from a month without an occurrence");
      } catch (error) {
        expect(error.statusCode).to.equal(400);
        expect(error.message).to.include(`does not occur in ${fromMonth}`);
      }
      expect(await repository.getDelaysByForecast(forecastId)).to.be.empty;
    };

    it("should reject delaying a quarterly forecast from a month it skips", async () => {
      const forecast = await service.createForecastItem(
        { category: "Quarterly Tax", amount: -900, frequency: "quarterly", target_month: "2025-01" },
      );

      await expectRejectedFromMonth(forecast.id, "2025-02", "2025-03");
    });

    it("should reject delaying a one-time forecast from another month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Gift", amount: -80, frequency: "once", target_month: "2025-03" },
      );

      await expectRejectedFromMonth(forecast.id, "2025-02", "2025-04");
    });

    it("should reject delaying a recurring forecast from after its end month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Lease", amount: -400, frequency: "monthly", target_month: "2025-01", forecast_type: "transaction", account_type: "cash", end_month: "2025-03" },
      );

      await expectRejectedFromMonth(forecast.id, "2025-05", "2025-06");
    });

    it("should reject delaying a scenario forecast from before its scenario starts", async () => {
      const scenario = await testServices.scenarioService.createScenario(
        `Delay range ${Date.now()}`,
        "",
        true,
        "2025-06",
        "2025-12",
      );
      const forecast = await service.createForecastItem(
        { category: "Scenario Rent", amount: -700, frequency: "monthly", scenario_id: scenario.id },
      );

      await expectRejectedFromMonth(forecast.id, "2025-02", "2025-07");
    });

    it("should reject delaying a cancelled occurrence", async () => {
      const forecast = await service.createForecastItem(
        { category: "Gym", amount: -40, frequency: "monthly", target_month: "2025-01" },
      );
      await service.cancelForecast(forecast.id, "2025-03", true);

      try {
        await service.delayForecast(forecast.id, "2025-05", "2025-06");
        expect.fail("Should have rejected a delay of a cancelled occurrence");
      } catch (error) {
        expect(error.statusCode).to.equal(400);
        expect(error.message).to.include("cancelled");
      }
      expect(await repository.getDelaysByForecast(forecast.id)).to.be.empty;
    });

    it("should reject delaying a one-time forecast past its end month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Deposit", amount: -300, frequency: "once", target_month: "2025-03", forecast_type: "transaction", account_type: "cash", end_month: "2025-03" },
      );

      try {
        await service.delayForecast(forecast.id, "2025-03", "2025-04");
        expect.fail("Should have rejected a delay past the end month");
      } catch (error) {
        expect(error.statusCode).to.equal(400);
        expect(error.message).to.include("end month");
      }
      const unchanged = await repository.getById(forecast.id);
      expect(unchanged.target_month).to.equal("2025-03");
      expect(await repository.getDelaysByForecast(forecast.id)).to.be.empty;
    });

    it("should reject delay for non-existent forecast", async () => {
      try {
        await service.delayForecast(99999, "2025-01", "2025-02");
        expect.fail("Should have thrown error for non-existent forecast");
      } catch (error) {
        expect(error.message).to.include("not found");
      }
    });
  });

  describe("getDelaysFromMonth", () => {
    it("should return all delays from a specific month", async () => {
      const forecast1 = await service.createForecastItem(
        { category: "Test1", amount: -100, frequency: "monthly" },
      );
      const forecast2 = await service.createForecastItem(
        { category: "Test2", amount: -200, frequency: "monthly" },
      );

      // Use unique test months to avoid conflicts
      const testFromMonth = "2026-05";
      const testToMonth1 = "2026-06";
      const testToMonth2 = "2026-07";

      await service.delayForecast(forecast1.id, testFromMonth, testToMonth1);
      await service.delayForecast(forecast2.id, testFromMonth, testToMonth2);
      await service.delayForecast(forecast1.id, testToMonth1, testToMonth2);

      const delays = await service.getDelaysFromMonth(testFromMonth);
      expect(delays).to.have.lengthOf(2);
      const forecastIds = delays.map((d) => d.forecast_id);
      expect(forecastIds).to.include(forecast1.id);
      expect(forecastIds).to.include(forecast2.id);
    });

    it("should return empty array if no delays from month", async () => {
      const delays = await service.getDelaysFromMonth("2029-12");
      expect(delays).to.be.an("array").that.is.empty;
    });
  });

  describe("getDelaysToMonth", () => {
    it("should return all delays to a specific month", async () => {
      const forecast1 = await service.createForecastItem(
        { category: "Test1", amount: -100, frequency: "monthly" },
      );
      const forecast2 = await service.createForecastItem(
        { category: "Test2", amount: -200, frequency: "monthly" },
      );

      // Use unique test months to avoid conflicts
      const testToMonth = "2027-08";
      const testFromMonth1 = "2027-06";
      const testFromMonth2 = "2027-07";

      await service.delayForecast(forecast1.id, testFromMonth1, testToMonth);
      await service.delayForecast(forecast2.id, testFromMonth2, testToMonth);

      const delays = await service.getDelaysToMonth(testToMonth);
      expect(delays).to.have.lengthOf(2);
      const forecastIds = delays.map((d) => d.forecast_id);
      expect(forecastIds).to.include(forecast1.id);
      expect(forecastIds).to.include(forecast2.id);
    });

    it("should return empty array if no delays to month", async () => {
      const delays = await service.getDelaysToMonth("2029-12");
      expect(delays).to.be.an("array").that.is.empty;
    });
  });

  describe("isForecastDelayedFromMonth", () => {
    it("should return true if forecast is delayed from month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );
      await service.delayForecast(forecast.id, "2025-01", "2025-02");

      const isDelayed = await service.isForecastDelayedFromMonth(
        forecast.id,
        "2025-01",
      );
      expect(isDelayed).to.be.true;
    });

    it("should return false if forecast is not delayed from month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );
      await service.delayForecast(forecast.id, "2025-01", "2025-02");

      const isDelayed = await service.isForecastDelayedFromMonth(
        forecast.id,
        "2025-03",
      );
      expect(isDelayed).to.be.false;
    });
  });

  describe("getForecastDelay", () => {
    it("should return delay details for specific forecast and month", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );
      await service.delayForecast(
        forecast.id,
        "2025-01",
        "2025-02",
        "Test reason",
      );

      const delay = await service.getForecastDelay(forecast.id, "2025-01");
      expect(delay).to.exist;
      expect(delay.forecast_id).to.equal(forecast.id);
      expect(delay.from_month).to.equal("2025-01");
      expect(delay.to_month).to.equal("2025-02");
      expect(delay.reason).to.equal("Test reason");
    });

    it("should return null if no delay exists", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );
      const delay = await service.getForecastDelay(forecast.id, "2025-01");
      expect(delay).to.be.null;
    });
  });

  describe("cancelDelay", () => {
    it("should delete a delay record", async () => {
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );
      const result = await service.delayForecast(
        forecast.id,
        "2025-01",
        "2025-02",
      );

      const success = await service.cancelDelay(result.delay.id);
      expect(success).to.be.true;

      const delay = await service.getForecastDelay(forecast.id, "2025-01");
      expect(delay).to.be.null;
    });

    it("restores a one-time forecast to its original month and leaves its notes alone (#459)", async () => {
      const forecast = await service.createForecastItem(
        { category: "Annual Fee", amount: -500, frequency: "once", notes: "Annual subscription", target_month: "2025-03" },
      );
      const result = await service.delayForecast(forecast.id, "2025-03", "2025-04", "Postponed");

      await service.cancelDelay(result.delay.id);

      const restored = await service.getForecastItem(forecast.id);
      expect(restored.target_month).to.equal("2025-03");
      expect(restored.notes).to.equal("Annual subscription");
      const again = await service.delayForecast(forecast.id, "2025-03", "2025-05");
      expect(again.forecast.target_month).to.equal("2025-05");
    });

    it("leaves a one-time forecast's notes empty when it had none (#459)", async () => {
      const forecast = await service.createForecastItem(
        { category: "Gift", amount: -80, frequency: "once", target_month: "2025-03" },
      );
      const result = await service.delayForecast(forecast.id, "2025-03", "2025-04");

      await service.cancelDelay(result.delay.id);

      const restored = await service.getForecastItem(forecast.id);
      expect(restored.target_month).to.equal("2025-03");
      expect(restored.notes || "").to.equal("");
    });

    it("strips a legacy [Delayed from ...] suffix from a one-time forecast's notes (#2707)", async () => {
      const forecast = await service.createForecastItem(
        { category: "Annual Fee", amount: -500, frequency: "once", notes: "Annual subscription", target_month: "2025-03" },
      );
      const result = await service.delayForecast(forecast.id, "2025-03", "2025-04", "Postponed");
      const legacy = "Annual subscription [Delayed from 2025-03 to 2025-04: Postponed]";
      await dbManager.runAsync("UPDATE forecasts SET notes = ? WHERE id = ?", [legacy, forecast.id]);

      await service.cancelDelay(result.delay.id);

      const restored = await service.getForecastItem(forecast.id);
      expect(restored.notes).to.equal("Annual subscription");
    });

    it("strips a legacy suffix that is the whole note, whatever its reason (#2707)", async () => {
      const forecast = await service.createForecastItem(
        { category: "Gift", amount: -80, frequency: "once", target_month: "2025-03" },
      );
      const result = await service.delayForecast(forecast.id, "2025-03", "2025-04");
      await dbManager.runAsync("UPDATE forecasts SET notes = ? WHERE id = ?", ["[Delayed from 2025-03 to 2025-04]", forecast.id]);

      await service.cancelDelay(result.delay.id);

      const restored = await service.getForecastItem(forecast.id);
      expect(restored.notes || "").to.equal("");
    });

    it("should return true even for non-existent delay", async () => {
      const success = await service.cancelDelay(99999);
      expect(success).to.be.true;
    });
  });

  describe("integration with reconciliation", () => {
    it("should exclude delayed forecasts from unmatched items", async () => {
      // This is tested in ReconciliationService tests, but we verify
      // the delay data is accessible
      const forecast = await service.createForecastItem(
        { category: "Test", amount: -100, frequency: "monthly" },
      );

      await service.delayForecast(forecast.id, "2025-01", "2025-02");

      const delays = await service.getDelaysFromMonth("2025-01");
      const delayedForecastIds = delays.map((d) => d.forecast_id);

      expect(delayedForecastIds).to.include(forecast.id);
    });
  });
  describe("delayForecast - atomic one-time delay (#2640)", () => {
    it("leaves no delay and keeps the month when moving the month fails", async () => {
      const forecast = await service.createForecastItem(
        { category: "Annual Fee", amount: -500, frequency: "once", target_month: "2025-03", scenario_id: null },
      );
      const realUpdate = repository.update;
      repository.update = async () => { throw new Error("disk I/O error"); };
      try {
        await service.delayForecast(forecast.id, "2025-03", "2025-04");
        expect.fail("delay should have failed");
      } catch (err) {
        expect(err.message).to.equal("disk I/O error");
      } finally {
        repository.update = realUpdate;
      }

      expect(await repository.getDelay(forecast.id, "2025-03")).to.not.exist;
      expect((await repository.getById(forecast.id)).target_month).to.equal("2025-03");
    });
  });
});
