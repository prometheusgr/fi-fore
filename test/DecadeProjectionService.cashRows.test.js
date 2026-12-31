// Years › Cash reads Income and Expenses on one money definition in every row: Savings moves are neither (#2534).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - Cash rows share one money definition (#2534)", function () {
  this.timeout(15000);
  let db;
  let years;
  let forecast;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("decade-cash-rows"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    await container.get("budgetRuleService").ensureDefaultRuleExists();
    years = container.get("decadeProjectionService");
    forecast = container.get("forecastService");
  });

  after(async () => {
    await db.close();
  });

  it("every row's Expenses leave out a monthly Savings outflow and Income leaves out Savings legs", async () => {
    await db.runAsync("DELETE FROM forecasts");
    await years.updateProjectionSetting("inflation_rate", 0);
    await years.updateProjectionSetting("income_growth_rate", 0);
    const add = (category, amount) => forecast.createForecastItem({ category, amount, frequency: "monthly", account_type: "cash" });
    await add("Income", 5000);
    await add("Rent", -2000);
    await add("Retirement Contributions", -500);

    const { projections } = await years.getDecadeProjection(5);

    for (const row of projections.slice(1)) {
      expect(row.annualIncome, `${row.year} income`).to.equal(60000);
      expect(row.annualExpenses, `${row.year} expenses`).to.equal(24000);
      expect(row.inflationAdjustment).to.equal(0);
    }
  });
});
