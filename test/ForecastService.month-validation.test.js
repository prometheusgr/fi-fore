const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("ForecastService rejects a month that is not YYYY-MM (#2647)", () => {
  let dbManager;
  let service;
  let itemId;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-month-validation"));
    service = createTestServices(dbManager).forecastService;
    await dbManager.waitUntilReady();
    itemId = (
      await service.createForecastItem({
        category: "Rent",
        amount: -900,
        frequency: "monthly",
        target_month: "2026-03",
      })
    ).id;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  async function rejection(promise) {
    try {
      await promise;
    } catch (error) {
      return { name: error.name, message: error.message };
    }
    return null;
  }

  it("cancelForecast refuses month 2026-13", async () => {
    const error = await rejection(service.cancelForecast(itemId, "2026-13", false));
    expect(error).to.deep.equal({
      name: "ValidationError",
      message: "Invalid month format. Expected YYYY-MM",
    });
  });

  it("changeForecastCategory occurrence scope refuses month 2026-13", async () => {
    const other = (
      await service.createForecastItem({ category: "Rent", amount: -900, frequency: "monthly", target_month: "2026-03" })
    ).id;
    const error = await rejection(service.changeForecastCategory(other, "Housing", "occurrence", "2026-13"));
    expect(error).to.deep.equal({
      name: "ValidationError",
      message: "A single-month change needs the month, as YYYY-MM",
    });
  });
});
