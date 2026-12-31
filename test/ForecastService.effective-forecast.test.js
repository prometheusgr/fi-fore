/**
 * Delays and cancellations change which forecasts count in a month (#422):
 * a delay moves the occurrence from its from-month to its to-month, a
 * cancellation removes it.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - effective forecast (delays & cancellations)", () => {
  let dbManager;
  let forecastService;
  let scenarioService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-effective"),
    );
    ({ forecastService, scenarioService } =
      createTestServices(dbManager));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    await dbManager.runAsync("UPDATE scenarios SET is_active = 0");
    for (const f of await forecastService.getAllForecastItems()) {
      await forecastService.deleteForecastItem(f.id);
    }
  });

  const monthly = (category, amount, accountType = "cash") =>
    forecastService.createForecastItem(
      { category, amount, frequency: "monthly", target_month: "2026-01", forecast_type: "transaction", account_type: accountType },
    );

  const once = (category, amount, month) =>
    forecastService.createForecastItem(
      { category, amount, frequency: "once", target_month: month, forecast_type: "transaction", account_type: "cash" },
    );

  describe("getEffectiveMonthlyForecast", () => {
    it("drops delayed and cancelled occurrences from the month (issue repro)", async () => {
      const delayed = await monthly("Restaurants", -40);
      const cancelled = await monthly("Restaurants", -60);
      await monthly("Restaurants", -25);
      await forecastService.delayForecast(delayed.id, "2026-03", "2026-04");
      await forecastService.cancelForecast(cancelled.id, "2026-03", false);

      const march = await forecastService.getEffectiveMonthlyForecast(
        "2026-03",
        "cash",
      );

      expect(march.expenses.total).to.equal(-25);
      expect(march.expenses.items.map((i) => i.amount)).to.deep.equal([-25]);
      expect(march.netForecast).to.equal(-25);
    });

    it("adds a delayed recurring occurrence to its to-month alongside that month's own", async () => {
      const rent = await monthly("Rent", -1000);
      await forecastService.delayForecast(rent.id, "2026-03", "2026-04");

      const april = await forecastService.getEffectiveMonthlyForecast(
        "2026-04",
        "cash",
      );

      expect(april.expenses.total).to.equal(-2000);
      expect(april.expenses.items).to.have.length(2);
    });

    it("counts a delayed one-time forecast once, in its new month only", async () => {
      const trip = await once("Travel", -500, "2026-03");
      await forecastService.delayForecast(trip.id, "2026-03", "2026-05");

      const march = await forecastService.getEffectiveMonthlyForecast("2026-03");
      const may = await forecastService.getEffectiveMonthlyForecast("2026-05");

      expect(march.expenses.total).to.equal(0);
      expect(may.expenses.total).to.equal(-500);
    });

    it("drops a permanently cancelled forecast from later months", async () => {
      const gym = await monthly("Gym", -50);
      await forecastService.cancelForecast(gym.id, "2026-03", true);

      const feb = await forecastService.getEffectiveMonthlyForecast("2026-02");
      const june = await forecastService.getEffectiveMonthlyForecast("2026-06");

      expect(feb.expenses.total).to.equal(-50);
      expect(june.expenses.total).to.equal(0);
    });

    it("keeps a delayed-in occurrence when the to-month's own occurrence is cancelled", async () => {
      const gym = await monthly("Gym", -50);
      await forecastService.delayForecast(gym.id, "2026-03", "2026-04");
      await forecastService.cancelForecast(gym.id, "2026-04", false);

      const april = await forecastService.getEffectiveMonthlyForecast("2026-04");

      expect(april.expenses.total).to.equal(-50);
    });

    it("keeps a deferred bill in its to-month after a later permanent cancellation", async () => {
      const rent = await monthly("Rent", -1000);
      await forecastService.delayForecast(rent.id, "2026-02", "2026-04");
      await forecastService.cancelForecast(rent.id, "2026-03", true);

      const april = await forecastService.getEffectiveMonthlyForecast("2026-04");

      expect(april.expenses.total).to.equal(-1000);
    });

    it("does not move an occurrence that was cancelled in its from-month", async () => {
      const gym = await monthly("Gym", -50);
      await forecastService.cancelForecast(gym.id, "2026-03", false);
      let error;
      try {
        await forecastService.delayForecast(gym.id, "2026-03", "2026-04");
      } catch (e) {
        error = e;
      }

      const april = await forecastService.getEffectiveMonthlyForecast("2026-04");

      expect(error).to.be.an("error");
      expect(april.expenses.total).to.equal(-50);
    });

    it("counts a one-time forecast edited back into a month it was once delayed from", async () => {
      const trip = await once("Travel", -500, "2026-03");
      await forecastService.delayForecast(trip.id, "2026-03", "2026-05");
      const moved = await forecastService.getForecastItem(trip.id);
      await forecastService.updateForecastItem(
        trip.id, { category: moved.category, amount: moved.amount, frequency: "once", notes: moved.notes, target_month: "2026-03", forecast_type: "transaction", account_type: "cash" },
      );

      const march = await forecastService.getEffectiveMonthlyForecast("2026-03");

      expect(march.expenses.total).to.equal(-500);
    });

    it("only moves delayed occurrences of the requested account type", async () => {
      const card = await monthly("Shopping", -80, "credit");
      await forecastService.delayForecast(card.id, "2026-03", "2026-04");

      const aprilCash = await forecastService.getEffectiveMonthlyForecast(
        "2026-04",
        "cash",
      );

      expect(aprilCash.expenses.total).to.equal(0);
    });
  });

  describe("getForecastProjection", () => {
    it("moves a delayed recurring occurrence between months in category, net and balance projections", async () => {
      const rent = await monthly("Rent", -1000);
      await forecastService.delayForecast(rent.id, "2026-03", "2026-04");

      const projection = await forecastService.getForecastProjection(
        3,
        "2026-03",
        false,
      );

      const rentRow = projection.categoryForecasts.find(
        (c) => c.category === "Rent",
      );
      expect(rentRow.monthlyAmounts["2026-03"] || 0).to.equal(0);
      expect(rentRow.monthlyAmounts["2026-04"]).to.equal(-2000);
      expect(rentRow.monthlyAmounts["2026-05"]).to.equal(-1000);
      expect(projection.monthlyNetForecast["2026-03"]).to.equal(0);
      expect(projection.monthlyNetForecast["2026-04"]).to.equal(-2000);
    });

    it("does not move a scenario forecast into a month after its scenario ends", async () => {
      const scenario = await scenarioService.createScenario(
        `Short trip ${Date.now()}`,
        "",
        true,
        "2026-03",
        "2026-03",
      );
      const item = await forecastService.createForecastItem(
        { category: "Trip Food", amount: -70, frequency: "monthly", target_month: "2026-03", scenario_id: scenario.id, forecast_type: "transaction", account_type: "cash" },
      );
      await forecastService.delayForecast(item.id, "2026-03", "2026-04");

      const projection = await forecastService.getForecastProjection(
        2,
        "2026-03",
        true,
      );
      const april = await forecastService.getEffectiveMonthlyForecast("2026-04");

      expect(projection.monthlyNetForecast["2026-04"]).to.equal(
        april.netForecast,
      );
    });

    it("leaves cancelled occurrences out of the projection", async () => {
      const gym = await monthly("Gym", -50);
      await forecastService.cancelForecast(gym.id, "2026-04", true);

      const projection = await forecastService.getForecastProjection(
        3,
        "2026-03",
        false,
      );

      expect(projection.monthlyNetForecast).to.deep.equal({
        "2026-03": -50,
        "2026-04": 0,
        "2026-05": 0,
      });
    });

    it("applies delays to the cash plan net", async () => {
      const rent = await monthly("Rent", -1000);
      await forecastService.delayForecast(rent.id, "2026-03", "2026-04");

      const projection = await forecastService.getForecastProjection(
        2,
        "2026-03",
        false,
      );

      expect(projection.monthlyNetForecastByType.cash["2026-03"] ?? 0).to.equal(0);
      expect(projection.monthlyNetForecastByType.cash["2026-04"]).to.equal(-2000);
    });
  });
});
