// Years: the baseline and Where Savings leads count a line that ends only in its months (#2490).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - baseline with lines that end (#2490)", function () {
  this.timeout(15000);

  const year = Number(getCurrentMonth().slice(0, 4));
  const nextYear = year + 1;
  let dbManager;
  let years;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-ending-baseline"));
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    years = container.get("decadeProjectionService");
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await years.updateProjectionSetting(key, 0);
    }
    const forecasts = container.get("forecastService");
    await forecasts.createForecastItem({ category: "Salary", amount: 4000, frequency: "monthly" });
    await forecasts.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly" });
    await forecasts.createForecastItem({
      category: "Kitchen redo",
      amount: -1500,
      frequency: "monthly",
      target_month: `${nextYear}-04`,
      end_month: `${nextYear}-06`,
    });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("reads one named year, with the ending line only in its months", async () => {
    const baseline = await years.getAnnualBaseline(nextYear);
    const outside = await years.getAnnualBaseline(nextYear + 1);

    expect(baseline.year).to.equal(nextYear);
    expect(baseline.annualExpenses).to.equal(12000 + 4500);
    expect(outside.annualExpenses).to.equal(12000);
  });

  it("names the year the projection's baseline reads, ending lines counted only in their months", async () => {
    const projection = await years.getDecadeProjection(5);

    expect(projection.baselineYear).to.equal(nextYear);
    expect(projection.baselineAnnualExpenses).to.equal(12000 + 4500);
  });

  it("runs the standard on the projection's year-by-year flows", async () => {
    const projection = await years.getDecadeProjection(5);
    const last = projection.projections[projection.projections.length - 1];
    const todayShare = ((projection.baselineAnnualIncome - projection.baselineAnnualExpenses) / projection.baselineAnnualIncome) * 100;
    const whatIf = years.getSavingsWhatIf(projection, todayShare);

    expect(whatIf.standard.endNetWorth).to.be.closeTo(last.endNetWorth, 0.01);
  });

  it("keeps a standard above today a constant share of each year's income", async () => {
    const projection = await years.getDecadeProjection(5);
    const last = projection.projections[projection.projections.length - 1];
    const todayShare = ((projection.baselineAnnualIncome - projection.baselineAnnualExpenses) / projection.baselineAnnualIncome) * 100;
    const whatIf = years.getSavingsWhatIf(projection, todayShare + 10);

    expect(whatIf.standard.endNetWorth - last.endNetWorth).to.be.closeTo(0.1 * 48000 * 5, 0.01);
  });
});
