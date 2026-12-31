// Year grows a home and shrinks a car each year (#2611): each owned thing at its own rate or its kind's default, from its As of month.

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - owned things change in value (#2611)", function () {
  this.timeout(15000);

  let dbManager;
  let years;
  let scenarios;
  let without;
  const options = { currentMonth: "2026-12" };

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-owned-growth"));
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    years = container.get("decadeProjectionService");
    scenarios = container.get("scenarioService");
    await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')`);
    await dbManager.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', 1, 'Pay', 10000, 'Income')`);
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await years.updateProjectionSetting(key, 0);
    }
    await container.get("forecastService").createForecastItem({ category: "Salary", amount: 1000, frequency: "monthly", account_type: "cash" });
    without = await years.getDecadeProjection(5, [], options);
    await dbManager.runAsync(
      `INSERT INTO owned_assets (kind, name, value, value_month, growth_rate) VALUES ('home', 'House', 300000, '2026-12', NULL), ('car', 'Car', 20000, '2026-12', NULL), ('other', 'Boat', 5000, '2026-12', -10)`,
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("starts at today's recorded values, so Year and Accounts read one net worth", async () => {
    const projection = await years.getDecadeProjection(5, [], options);
    expect(projection.projections[0].startNetWorth).to.equal(without.projections[0].startNetWorth + 325000);
    expect(projection.projections[0].ownedValue).to.equal(325000);
  });

  it("grows the home at +3% and shrinks the car at -15% by default, the boat at its own rate, every year's net worth with them", async () => {
    const projection = await years.getDecadeProjection(5, [], options);
    const second = 300000 * 1.03 + 20000 * 0.85 + 5000 * 0.9;
    expect(projection.projections[1].ownedValue).to.be.closeTo(second, 0.01);
    projection.projections.forEach((row, i) => {
      expect(row.endNetWorth - without.projections[i].endNetWorth).to.be.closeTo(row.ownedValue, 0.01);
    });
    expect(projection.ownedPaths.map((p) => [p.name, p.rate, p.isDefault])).to.deep.equal([
      ["House", 3, true],
      ["Car", -15, true],
      ["Boat", -10, false],
    ]);
  });

  it("holds this year at the entered value however old its As of month, in the Owned band and the paths alike (#2617)", async () => {
    await dbManager.runAsync(`INSERT INTO owned_assets (kind, name, value, value_month, growth_rate) VALUES ('home', 'Old house', 100000, '2015-06', NULL)`);
    const projection = await years.getDecadeProjection(5, [], options);
    const old = projection.ownedPaths.find((p) => p.name === "Old house");
    expect(old.yearEnd.slice(0, 2)).to.deep.equal([100000, 103000]);
    expect(projection.projections[0].ownedValue).to.equal(425000);
    expect(projection.projections[1].ownedValue).to.be.closeTo(300000 * 1.03 + 20000 * 0.85 + 5000 * 0.9 + 103000, 0.01);
    expect(projection.ownedGroups).to.deep.equal([]);
    await dbManager.runAsync(`DELETE FROM owned_assets WHERE name = 'Old house'`);
  });

  it("follows the defaults the household sets", async () => {
    await years.updateProjectionSetting("car_value_rate", -20);
    const projection = await years.getDecadeProjection(5, [], options);
    expect(projection.ownedPaths[1].yearEnd[1]).to.equal(16000);
    await years.updateProjectionSetting("car_value_rate", -15);
  });

  it("moves a what-if's line with the owned values, so its difference from the plan holds", async () => {
    const forecast = ServiceContainer.forDatabase(dbManager).get("forecastService");
    const scenarioId = (await scenarios.createScenario("Bonus", undefined, false, "2026-01")).id;
    await forecast.createForecastItem({ category: "Bonus", amount: 1000, frequency: "monthly", account_type: "cash", scenario_id: scenarioId });
    const projection = await years.getDecadeProjection(5, [scenarioId], options);
    const [overlay] = projection.scenarioOverlays;
    const plan = projection.projections;
    expect(overlay.yearlyNetWorth[plan[0].year]).to.equal(plan[0].endNetWorth);
    expect(overlay.yearlyNetWorth[plan[5].year] - plan[5].endNetWorth).to.be.closeTo(12000 * 5, 0.01);
  });

  it("runs the Savings what-if with the owned values of the last year", async () => {
    const projection = await years.getDecadeProjection(5, [], options);
    const whatIf = years.getSavingsWhatIf(projection, 0);
    const last = projection.projections[5];
    expect(whatIf.today.endNetWorth).to.equal(last.endNetWorth);
    expect(whatIf.standard.endNetWorth - last.endNetWorth).to.be.closeTo(-(whatIf.yearlyDifference * 5), 0.01);
  });
});
