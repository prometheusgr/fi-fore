const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("ForecastService - scenario items keep account_type and end_month (#456)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-item-columns"));
    services = createTestServices(dbManager);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
    await dbManager.runAsync(
      "INSERT INTO scenarios (id, name, description, is_active, start_month, end_month) VALUES (1, 'S', 'd', true, '2026-01', NULL)",
    );
    await dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, end_month, account_type, scenario_id) VALUES
       (1, 'CreditItem', -50, 'monthly', '2026-01', NULL, 'credit', 1),
       (2, 'EndingItem', -70, 'monthly', '2026-01', '2026-02', 'cash', 1)`,
    );
  });

  const ids = (f) => [...f.income.items, ...f.expenses.items].map((i) => i.id);

  it("keeps a credit scenario item out of the cash monthly forecast", async () => {
    const cash = await services.forecastService.getMonthlyForecast("2026-02", "cash");
    expect(ids(cash)).to.not.include(1);
    const credit = await services.forecastService.getMonthlyForecast("2026-02", "credit");
    expect(ids(credit)).to.include(1);
  });

  it("stops a scenario item after its own end_month", async () => {
    const feb = await services.forecastService.getMonthlyForecast("2026-02");
    expect(ids(feb)).to.include(2);
    const mar = await services.forecastService.getMonthlyForecast("2026-03");
    expect(ids(mar)).to.not.include(2);
  });

  it("selects account_type and end_month in every scenario forecast query", async () => {
    const repo = services.scenarioService.repository;
    const rows = [
      ...(await repo.getScenarioForecasts(1)),
      ...(await repo.getActiveScenarioForecastsForMonth("2026-02")),
      ...(await repo.getAllActiveScenarioForecastsWithScenarios()),
    ];
    expect(rows).to.have.lengthOf(6);
    for (const row of rows) {
      expect(row).to.have.property("account_type");
      expect(row).to.have.property("end_month");
    }
  });
});
