// Years: income grows by a rate the household sets, defaulting to inflation's (#2057).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { DecadeProjectionService } = require("../dist/services/DecadeProjectionService");
const { ProjectionSettingsRepository } = require("../dist/repositories/ProjectionSettingsRepository");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("DecadeProjectionService - income growth (#2057)", function () {
  this.timeout(15000);
  let dbManager;
  let years;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("income-growth"));
    await dbManager.waitUntilReady();
    const services = createTestServices(dbManager);
    years = new DecadeProjectionService(
      new ProjectionSettingsRepository(dbManager),
      services.forecastService,
      services.accountService,
      services.scenarioService,
    );
    await services.forecastService.createForecastItem({ category: "Salary", amount: 5000, frequency: "monthly" });
    await services.forecastService.createForecastItem({ category: "Rent", amount: -4000, frequency: "monthly" });
    await years.updateProjectionSetting("investment_growth_rate", 0);
    await years.updateProjectionSetting("savings_interest_rate", 0);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("defaults to 3%, the inflation default, for an existing household", async () => {
    const settings = await years.getProjectionSettings();
    expect(settings.income_growth_rate).to.equal(3);
    expect(settings.inflation_rate).to.equal(3);
  });

  it("is editable with the other projection settings", async () => {
    const all = await years.getAllProjectionSettings();
    expect(all.map((s) => s.setting_key)).to.include("income_growth_rate");
    await years.updateProjectionSetting("income_growth_rate", 4);
    await years.resetProjectionSettings();
    expect((await years.getProjectionSettings()).income_growth_rate).to.equal(3);
  });

  it("0% reproduces flat income", async () => {
    await years.updateProjectionSetting("income_growth_rate", 0);
    const projection = await years.getDecadeProjection(5);
    const [, first, , , , last] = projection.projections;
    expect(last.annualIncome).to.be.closeTo(first.annualIncome, 1e-6);
  });

  it("equal growth keeps the spending share flat", async () => {
    await years.updateProjectionSetting("inflation_rate", 3);
    await years.updateProjectionSetting("income_growth_rate", 3);
    const projection = await years.getDecadeProjection(5);
    const last = projection.projections[5];
    expect(last.annualIncome).to.be.closeTo(projection.yearFlows[5].income * Math.pow(1.03, 5), 1e-6);
    expect(last.annualExpenses / last.annualIncome).to.be.closeTo(projection.yearFlows[5].spending / projection.yearFlows[5].income, 1e-9);
  });

  it("feeds net worth: higher income growth ends richer", async () => {
    await years.updateProjectionSetting("income_growth_rate", 0);
    const flat = await years.getDecadeProjection(5);
    await years.updateProjectionSetting("income_growth_rate", 5);
    const grown = await years.getDecadeProjection(5);
    expect(grown.projections[5].endNetWorth).to.be.greaterThan(flat.projections[5].endNetWorth);
  });
});
