// Years: the annual baseline sums its recurring items, base and active scenarios (#1719).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { DecadeProjectionService } = require("../dist/services/DecadeProjectionService");
const { ProjectionSettingsRepository } = require("../dist/repositories/ProjectionSettingsRepository");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("DecadeProjectionService - annual baseline (#1719)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  const nextYear = Number(getCurrentMonth().slice(0, 4)) + 1;
  let years;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-baseline"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    years = new DecadeProjectionService(
      new ProjectionSettingsRepository(dbManager),
      services.forecastService,
      services.accountService,
      services.scenarioService,
    );
    const month = getCurrentMonth();
    const active = await services.scenarioService.createScenario("Raise", undefined, true, month);
    const inactive = await services.scenarioService.createScenario("Sabbatical", undefined, false, month);
    const add = (input) => services.forecastService.createForecastItem(input);
    await add({ category: "Salary", amount: 3000, frequency: "monthly" });
    await add({ category: "Bonus", amount: 6000, frequency: "yearly", target_month: month });
    await add({ category: "Rent", amount: -2000, frequency: "monthly" });
    await add({ category: "Insurance", amount: -900, frequency: "quarterly" });
    await add({ category: "Tax refund", amount: 1200, frequency: "once", target_month: month });
    await add({ category: "Laptop", amount: -1500, frequency: "once", target_month: month });
    await add({ category: "Raise", amount: 500, frequency: "monthly", scenario_id: active.id });
    await add({ category: "Sabbatical", amount: -3000, frequency: "monthly", scenario_id: inactive.id });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("totals the breakdown to the headline baseline", async () => {
    const baseline = await years.getAnnualBaseline(nextYear);
    const projection = await years.getDecadeProjection(5);
    const sum = (items) => items.reduce((total, item) => total + item.annualAmount, 0);

    expect(sum(baseline.income)).to.equal(projection.baselineAnnualIncome);
    expect(-sum(baseline.expenses)).to.equal(projection.baselineAnnualExpenses);
    expect(baseline.annualIncome).to.equal(projection.baselineAnnualIncome);
    expect(baseline.annualExpenses).to.equal(projection.baselineAnnualExpenses);
  });

  it("keeps recurring base and active-scenario items, largest first", async () => {
    const baseline = await years.getAnnualBaseline(nextYear);

    expect(baseline.income.map((item) => [item.category, item.annualAmount])).to.deep.equal([
      ["Bonus", 6000],
      ["Salary", 36000],
      ["Raise", 6000],
    ]);
    expect(baseline.expenses.map((item) => [item.category, item.annualAmount])).to.deep.equal([
      ["Rent", -24000],
      ["Insurance", -3600],
    ]);
    expect(baseline.annualIncome).to.equal(48000);
    expect(baseline.annualExpenses).to.equal(27600);
  });
});
