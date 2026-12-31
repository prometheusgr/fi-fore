// getForecastProjection must not run a scenario-impact query whose result it never reads (#2652).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService.getForecastProjection - discarded scenario query (#2652)", () => {
  let dbManager;
  let forecastService;
  let scenarioService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-discarded-scenario-query"),
    );
    ({ forecastService, scenarioService } = createTestServices(dbManager));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const countScenarioImpactQueries = async (includeScenarios) => {
    const repository = scenarioService["repository"];
    const original = repository.getAllActiveScenarioForecastsWithScenarios;
    let calls = 0;
    repository.getAllActiveScenarioForecastsWithScenarios = async (...args) => {
      calls += 1;
      return original.apply(repository, args);
    };
    try {
      await forecastService.getForecastProjection(3, "2026-03", includeScenarios);
    } finally {
      repository.getAllActiveScenarioForecastsWithScenarios = original;
    }
    return calls;
  };

  it("does not run the scenario-impact query when scenarios are included", async () => {
    expect(await countScenarioImpactQueries(true)).to.equal(0);
  });

  it("does not run the scenario-impact query when scenarios are excluded", async () => {
    expect(await countScenarioImpactQueries(false)).to.equal(0);
  });
});
