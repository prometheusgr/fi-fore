// Years › Charges pairs Savings legs month by month, carrying what a month leaves unpaired, so the year adds up as the baseline pairs it (#2333).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - year charges pair Savings legs month by month (#2333)", function () {
  this.timeout(15000);
  const year = 2030;
  const reach = { first: 2029, last: 2031 };
  let db;
  let years;
  let forecast;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("decade-year-charges-savings"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    await container.get("budgetRuleService").ensureDefaultRuleExists();
    years = container.get("decadeProjectionService");
    forecast = container.get("forecastService");
  });

  after(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM forecasts");
  });

  const add = (category, amount, frequency, target_month) =>
    forecast.createForecastItem({ category, amount, frequency, target_month, account_type: "cash" });

  async function baselineSaved() {
    const b = await years.getAnnualBaseline(year);
    const income = b.annualIncome - b.annualSavingsLeg - b.annualSavingsKept - b.annualInvestmentInflow;
    const spending = b.annualExpenses - b.annualSavings - b.annualSavingsKept;
    return income - spending;
  }

  for (const depositMonth of ["2029-01", "2029-02"]) {
    it(`a quarterly cash-account leg from ${depositMonth} and a monthly Savings outflow save what the baseline saves`, async () => {
      await add("Income", 5000, "monthly", "2029-01");
      await add("Rent", -2000, "monthly", "2029-01");
      await add("Retirement Contributions", -500, "monthly", "2029-01");
      await add("Savings deposit", 1500, "quarterly", depositMonth);

      const { months, total } = await years.getYearCharges(year, reach);

      expect(total.saved).to.equal(await baselineSaved());
      expect(total.saved).to.equal(36000);
      expect(months.reduce((sum, m) => sum + m.saved, 0)).to.equal(total.saved);
    });
  }
});
