// Forecast items that repeat every N months from an anchor month (#1362).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("ForecastService - every N months (#1362)", function () {
  this.timeout(15000);

  let dbManager;
  let service;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-every-n-months"));
    await dbManager.waitUntilReady();
    service = createTestServices(dbManager).forecastService;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  function createEvery(interval, targetMonth = "2026-11", endMonth) {
    return service.createForecastItem(
      { category: "Utilities", amount: -80, frequency: "every_n_months", notes: "Water", target_month: targetMonth, forecast_type: "transaction", account_type: "cash", end_month: endMonth, interval_months: interval },
    );
  }

  it("stores an every-N-months item as monthly with its interval and anchor", async () => {
    const item = await createEvery(2);

    const stored = await service.getForecastItem(item.id);
    expect(stored.frequency).to.equal("monthly");
    expect(stored.interval_months).to.equal(2);
    expect(stored.target_month).to.equal("2026-11");
  });

  it("changes the interval on edit and clears it when switched back to monthly", async () => {
    const item = await createEvery(2);

    const edited = await service.updateForecastItem(
      item.id, { category: "Utilities", amount: -80, frequency: "every_n_months", notes: "Water", target_month: "2026-11", forecast_type: "transaction", account_type: "cash", interval_months: 3 },
    );
    expect(edited.interval_months).to.equal(3);

    const monthly = await service.updateForecastItem(
      item.id, { category: "Utilities", amount: -80, frequency: "monthly", notes: "Water", target_month: "2026-11", forecast_type: "transaction", account_type: "cash", interval_months: 3 },
    );
    expect(monthly.frequency).to.equal("monthly");
    expect(monthly.interval_months).to.equal(null);
  });

  it("shows the item only in matching months, across a year boundary", async () => {
    await createEvery(2);

    const months = ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];
    const shown = [];
    for (const month of months) {
      const forecast = await service.getMonthlyForecast(month);
      if (forecast.expenses.items.some((item) => item.category === "Utilities")) shown.push(month);
    }

    expect(shown).to.deep.equal(["2026-11", "2027-01", "2027-03"]);
  });

  it("rejects an interval outside 2 to 24 months or without a first month", async () => {
    for (const bad of [1, 25, 2.5, undefined]) {
      let error;
      try {
        await createEvery(bad);
      } catch (caught) {
        error = caught;
      }
      expect(error, `interval ${bad}`).to.have.property("name", "ValidationError");
    }

    let missingAnchor;
    try {
      await createEvery(2, null);
    } catch (caught) {
      missingAnchor = caught;
    }
    expect(missingAnchor).to.have.property("name", "ValidationError");
  });

  it("keeps an existing monthly item every month (no interval)", async () => {
    const item = await service.createForecastItem({ category: "Rent", amount: -1500, frequency: "monthly", target_month: "2026-11" });

    const stored = await service.getForecastItem(item.id);
    expect(stored.interval_months).to.equal(null);
  });
});
