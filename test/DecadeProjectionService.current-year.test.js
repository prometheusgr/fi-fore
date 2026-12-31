// Years: the current year's end comes from the monthly forecast; later years from it (#1171).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { DecadeProjectionService } = require("../dist/services/DecadeProjectionService");
const { ProjectionSettingsRepository } = require("../dist/repositories/ProjectionSettingsRepository");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("DecadeProjectionService - current year from the monthly forecast (#1171)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let years;
  const month = getCurrentMonth();
  const monthsLeft = 12 - Number(month.slice(5)) + 1;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-current-year"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    years = new DecadeProjectionService(
      new ProjectionSettingsRepository(dbManager),
      services.forecastService,
      services.accountService,
      services.scenarioService,
    );
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Years Checking', 'cash'), (2, 'Years Card', 'credit'), (3, 'Years Brokerage', 'investment')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Years Checking')) ORDER BY name = 'Years Checking' DESC, id LIMIT 1), 'Pay', 10000, 'Income'),
      ('2026-01-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Years Card')) ORDER BY name = 'Years Card' DESC, id LIMIT 1), 'Shop', -500, 'Shopping'),
      ('2026-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Years Brokerage')) ORDER BY name = 'Years Brokerage' DESC, id LIMIT 1), 'Deposit', 20000, 'Invest')
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecasts");
    await years.updateProjectionSetting("investment_growth_rate", 0);
    await years.updateProjectionSetting("savings_interest_rate", 0);
    await years.updateProjectionSetting("inflation_rate", 0);
    await years.updateProjectionSetting("income_growth_rate", 0);
  });

  async function seedPlan() {
    await services.forecastService.createForecastItem({ category: "Salary", amount: 3000, frequency: "monthly" });
    await services.forecastService.createForecastItem({ category: "Rent", amount: -2000, frequency: "monthly" });
    await services.forecastService.createForecastItem({ category: "Tax", amount: -4000, frequency: "once", target_month: month });
  }

  it("ends the current year at the monthly forecast's December net worth", async () => {
    await seedPlan();

    const projection = await years.getDecadeProjection(5);
    const outlook = await services.forecastService.getExpectedNetWorth(monthsLeft, month);
    const december = outlook.months[outlook.months.length - 1];
    const current = projection.projections[0];

    expect(december.month.slice(5)).to.equal("12");
    expect(current.startNetWorth).to.equal(29500);
    expect(current.endNetWorth).to.equal(december.netWorth);
    expect(current.endNetWorth).to.equal(29500 + monthsLeft * 1000 - 4000);
    expect(current.cashBalance).to.equal(december.cash);
    expect(current.creditBalance).to.equal(-500);
    expect(current.investmentBalance).to.equal(20000);
  });

  it("counts a one-time item this year in the current year only", async () => {
    await seedPlan();

    const [current, next] = (await years.getDecadeProjection(5)).projections;

    expect(next.endNetWorth - current.endNetWorth).to.equal(12 * 1000);
  });

  it("starts later years from the current year's end, with growth as before", async () => {
    await seedPlan();
    await years.updateProjectionSetting("investment_growth_rate", 10);
    await years.updateProjectionSetting("savings_interest_rate", 2);
    await years.updateProjectionSetting("inflation_rate", 5);

    const [current, next] = (await years.getDecadeProjection(5)).projections;

    expect(next.startNetWorth).to.equal(current.endNetWorth);
    expect(next.investmentBalance).to.be.closeTo(current.investmentBalance * 1.1, 0.001);
    expect(next.cashBalance).to.be.closeTo(current.cashBalance * 1.02 + 36000 - 24000 * 1.05, 0.001);
    expect(next.creditBalance).to.equal(current.creditBalance);
  });
  it("counts a what-if item only in the months it occurs inside the scenario (#460)", async () => {
    const next = Number(month.slice(0, 4)) + 1;
    const scenario = await services.scenarioService.createScenario("Short", undefined, false, `${next}-01`, `${next}-05`);
    await services.scenarioService.createScenarioItem(scenario.id, "Shopping", -100, "quarterly", `${next}-03`);

    const [overlay] = (await years.getDecadeProjection(5, [scenario.id])).scenarioOverlays;

    expect(overlay.yearlyNetWorth[next] - overlay.yearlyNetWorth[next - 1]).to.equal(-100);
  });
});
