// Years: a plan line with an end month stops in the projection, a what-if's included (#2465).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - lines that end (#2465)", function () {
  this.timeout(15000);

  const month = getCurrentMonth();
  const year = Number(month.slice(0, 4));
  const nextYear = `${year + 1}`;
  let dbManager;
  let container;
  let years;
  let forecasts;
  let scenarios;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-end-months"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    years = container.get("decadeProjectionService");
    forecasts = container.get("forecastService");
    scenarios = container.get("scenarioService");
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (3, 'Car loan', 'credit')");
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05', 1, 'Pay', 10000, 'Income'),
      ('2026-01-07', 3, 'Opening balance', -6000, 'Loans')
    `);
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await years.updateProjectionSetting(key, 0);
    }
    await forecasts.createForecastItem({ category: "Salary", amount: 3000, frequency: "monthly" });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM loans");
    await dbManager.runAsync("DELETE FROM forecasts WHERE category != 'Salary'");
    await dbManager.runAsync("DELETE FROM scenarios");
  });

  const netWorthGain = (projection, i) => projection.projections[i].endNetWorth - projection.projections[i - 1].endNetWorth;

  it("counts a plan line only up to its end month", async () => {
    await forecasts.createForecastItem({ category: "Daycare", amount: -1000, frequency: "monthly", end_month: `${nextYear}-06` });
    const projection = await years.getDecadeProjection(5);

    expect(netWorthGain(projection, 1)).to.equal(36000 - 6000);
    expect(netWorthGain(projection, 2)).to.equal(36000);
  });

  it("stops a line of a what-if in the plan at its end month", async () => {
    const kitchen = await scenarios.createScenario("Kitchen redo", undefined, true, `${nextYear}-04`, `${nextYear}-06`);
    await forecasts.createForecastItem({ category: "Home Improvement", amount: -1500, frequency: "monthly", target_month: `${nextYear}-04`, scenario_id: kitchen.id });
    const projection = await years.getDecadeProjection(5);

    expect(netWorthGain(projection, 1)).to.equal(36000 - 4500);
    expect(netWorthGain(projection, 2)).to.equal(36000);
  });

  it("stops a line of a what-if overlay at its end month, and counts it from its own start", async () => {
    const car = await scenarios.createScenario("A car", undefined, false, `${nextYear}-03`);
    await forecasts.createForecastItem({ category: "Automotive", amount: -400, frequency: "monthly", target_month: `${nextYear}-03`, end_month: `${year + 2}-02`, scenario_id: car.id });
    const projection = await years.getDecadeProjection(5, [car.id]);
    const overlay = projection.scenarioOverlays[0].yearlyNetWorth;
    const plan = (y) => projection.projections.find((row) => row.year === y).endNetWorth;

    expect(plan(year + 1) - overlay[year + 1]).to.equal(4000);
    expect(plan(year + 2) - overlay[year + 2]).to.equal(4800);
    expect(plan(year + 3) - overlay[year + 3]).to.equal(4800);
  });

  it("combines what-ifs into one overlay, each counted once", async () => {
    const car = await scenarios.createScenario("A car", undefined, false, `${nextYear}-01`);
    const child = await scenarios.createScenario("A child", undefined, false, `${nextYear}-01`);
    await forecasts.createForecastItem({ category: "Automotive", amount: -400, frequency: "monthly", target_month: `${nextYear}-01`, scenario_id: car.id });
    await forecasts.createForecastItem({ category: "Childcare", amount: -100, frequency: "monthly", target_month: `${nextYear}-01`, scenario_id: child.id });
    const projection = await years.getDecadeProjection(5, [], { combine: [car.id, child.id, car.id] });
    const plan = projection.projections[1].endNetWorth;

    expect(projection.combinedOverlay.scenarioIds).to.deep.equal([car.id, child.id]);
    expect(plan - projection.combinedOverlay.yearlyNetWorth[year + 1]).to.equal(6000);
  });

  it("leaves a what-if already in the plan out of an overlay, as the plan counts it", async () => {
    const raise = await scenarios.createScenario("Raise", undefined, true, `${nextYear}-01`);
    await forecasts.createForecastItem({ category: "Salary", amount: 100, frequency: "monthly", target_month: `${nextYear}-01`, scenario_id: raise.id });
    const projection = await years.getDecadeProjection(5, [raise.id]);

    expect(projection.scenarioOverlays[0].yearlyNetWorth[year + 2]).to.equal(projection.projections[2].endNetWorth);
  });

  it("keeps a marked loan's payment going past its end month, as the loan's payoff hands it back", async () => {
    const payment = await forecasts.createForecastItem({ category: "Loans", notes: "Car payment", amount: -500, frequency: "monthly", end_month: `${nextYear}-06` });
    await container.get("loanService").saveFor(3, { annual_rate: 0, payment_forecast_id: payment.id });
    const projection = await years.getDecadeProjection(5);

    expect(netWorthGain(projection, 2)).to.equal(36000);
  });

  it("runs from the month it is given, not the process clock", async () => {
    const projection = await years.getDecadeProjection(5, [], { currentMonth: addMonths(month, 12) });

    expect(projection.years[0]).to.equal(year + 1);
  });
});
