// Year counts what the household owns at its recorded value, so Year and Accounts read one net worth (#2588); rates of 0 hold it flat (#2611).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - owned things (#2588)", function () {
  this.timeout(15000);

  let dbManager;
  let years;
  let scenarios;
  let without;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-owned"));
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    years = container.get("decadeProjectionService");
    scenarios = container.get("scenarioService");
    await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')`);
    await dbManager.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', 1, 'Pay', 10000, 'Income')`);
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate", "home_value_rate", "car_value_rate"]) {
      await years.updateProjectionSetting(key, 0);
    }
    without = await years.getDecadeProjection(5);
    await dbManager.runAsync(`INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('home', 'House', 300000, '2026-01'), ('car', 'Car', 20000, '2026-01')`);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("starts at the net worth Accounts reads, owned values included", async () => {
    const projection = await years.getDecadeProjection(5);
    expect(projection.projections[0].startNetWorth).to.equal(without.projections[0].startNetWorth + 320000);
  });

  it("counts the owned value in every year's net worth, and keeps it as its own figure", async () => {
    const projection = await years.getDecadeProjection(5);
    projection.projections.forEach((row, i) => {
      expect(row.ownedValue).to.equal(320000);
      expect(row.endNetWorth).to.equal(without.projections[i].endNetWorth + 320000);
    });
  });

  it("counts it in a what-if's line too, so its difference from the plan holds", async () => {
    const forecast = ServiceContainer.forDatabase(dbManager).get("forecastService");
    const scenarioId = (await scenarios.createScenario("Bonus", undefined, false, "2026-01")).id;
    await forecast.createForecastItem({ category: "Bonus", amount: 1000, frequency: "monthly", account_type: "cash", scenario_id: scenarioId });
    const projection = await years.getDecadeProjection(5, [scenarioId]);
    const [overlay] = projection.scenarioOverlays;
    const plan = projection.projections;
    expect(overlay.yearlyNetWorth[plan[0].year]).to.equal(plan[0].endNetWorth);
    expect(overlay.yearlyNetWorth[plan[5].year]).to.be.greaterThan(plan[5].endNetWorth);
    expect(overlay.yearlyNetWorth[plan[5].year] - plan[5].endNetWorth).to.equal(12000 * 5);
  });
});
