const { expect } = require("chai");
const { pinTimezone } = require("./helpers/pinTimezone");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");

// Cash steps forward: a later start must still count the plan between today and then (#499).
describe("ForecastService.getForecastProjection from a future month", () => {
  pinTimezone("America/Chicago");

  let dbManager;
  let forecastService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("projection-future-start"));
    let accountService;
    ({ forecastService, accountService } = createTestServices(dbManager));
    await accountService.createAccount("Future Checking", "cash");
    await forecastService.createForecastItem({ category: "Pay", amount: 1000, frequency: "monthly", forecast_type: "transaction", account_type: "cash" });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("starts at the month asked for, counting the plan in between once", async () => {
    const start = addMonths(getCurrentMonth(), 3);
    const projection = await forecastService.getForecastProjection(2, start);

    expect(projection.months).to.deep.equal([start, addMonths(start, 1)]);
    expect(projection.leadNet).to.equal(3000);
    expect(Object.keys(projection.monthlyNetForecast)).to.deep.equal(projection.months);
  });

  it("drops categories that only have plan items before the start", async () => {
    const next = addMonths(getCurrentMonth(), 1);
    const item = await forecastService.createForecastItem({ category: "Trip", amount: -800, frequency: "once", target_month: next, forecast_type: "transaction", account_type: "cash" });

    const projection = await forecastService.getForecastProjection(2, addMonths(getCurrentMonth(), 3));

    expect(projection.categoryForecasts.map((c) => c.category)).to.not.include("Trip");
    await forecastService.deleteForecastItem(item.id);
  });

  it("projects at most MAX_PROJECTION_LEAD_MONTHS ahead of today", async () => {
    const { MAX_PROJECTION_LEAD_MONTHS } = require("../dist/services/ForecastService");
    const projection = await forecastService.getForecastProjection(2, "9999-12");

    expect(projection.months[0]).to.equal(addMonths(getCurrentMonth(), MAX_PROJECTION_LEAD_MONTHS));
  });

  it("has no lead when it starts this month", async () => {
    const projection = await forecastService.getForecastProjection(2, getCurrentMonth());

    expect(projection.leadNet).to.equal(0);
  });
});
