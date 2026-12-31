// #1822: a plan item in the Savings bucket moves cash into investments; it never leaves net worth.

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { getCurrentMonth, getCurrentDate } = require("../dist/utils/dateUtils");

describe("Planned Savings outflows stay in net worth (#1822)", function () {
  this.timeout(30000);
  const month = getCurrentMonth();
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("expected-net-worth-savings"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    services = {
      forecast: container.get("forecastService"),
      home: container.get("homeService"),
      years: container.get("decadeProjectionService"),
      scenarioService: container.get("scenarioService"),
      budgetRules: container.get("budgetRuleService"),
    };
    await services.budgetRules.ensureDefaultRuleExists();
    await db.runAsync(
      "INSERT INTO accounts (name, account_type) VALUES ('Savers Checking', 'cash'), ('Savers Brokerage', 'investment')",
    );
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2020-01-01', (SELECT id FROM accounts WHERE name = 'Savers Checking'), 'Opening', 10000, 'Income')",
    );
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await services.years.updateProjectionSetting(key, 0);
    }
  });

  after(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM reconciliation_matches");
    await db.runAsync("DELETE FROM transactions WHERE description <> 'Opening'");
    await db.runAsync("DELETE FROM forecasts");
    await db.runAsync("DELETE FROM scenarios");
  });

  const plan = (category, amount, account_type = "cash") =>
    services.forecast.createForecastItem({ category, amount, frequency: "monthly", target_month: month, account_type });

  it("moves a planned Savings outflow from cash into the investment balance", async () => {
    await plan("Income", 5000);
    await plan("Investments", -1000);

    const { months } = await services.forecast.getExpectedNetWorth(3, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([15000, 20000, 25000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000, 3000]);
    expect(months.map((m) => m.cash)).to.deep.equal([14000, 18000, 22000]);
  });

  it("moves the Savings planned between today and a later first month too", async () => {
    await plan("Investments", -1000);
    const [, nextMonth] = (await services.forecast.getExpectedNetWorth(2, month)).months.map((m) => m.month);

    const { months } = await services.forecast.getExpectedNetWorth(2, nextMonth);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([2000, 3000]);
  });

  it("still takes a non-Savings outflow off net worth", async () => {
    await plan("Rent", -1000);

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([9000, 8000]);
    expect(months.map((m) => m.investment)).to.deep.equal([0, 0]);
  });

  it("does not count a contribution twice when the plan also adds it to the investment account", async () => {
    await plan("Investments", -1000);
    await plan("Investments", 1000, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000]);
  });

  const once = (category, amount, target_month, account_type = "cash") =>
    services.forecast.createForecastItem({ category, amount, frequency: "once", target_month, account_type });

  it("counts a contribution once when its investment leg sits in another category (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000]);
  });

  it("keeps a planned investment fee off net worth beside a cross-category contribution (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");
    await plan("Fees", -20, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([9980, 9960]);
    expect(months.map((m) => m.investment)).to.deep.equal([980, 1960]);
  });

  it("adds the investment leg still to come once this month's cash leg is paid (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE name = 'Savers Checking'), 'To brokerage', -1000, 'Investments')",
      [getCurrentDate()],
    );

    const { today, months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(today).to.equal(9000);
    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000]);
  });

  it("pairs this month's open cash leg with an investment leg already in today's balance (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");
    await db.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Paired Brokerage', 'investment')");
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE name = 'Paired Brokerage'), 'Deposit', 1000, 'Brokerage deposit')",
      [getCurrentDate()],
    );

    try {
      const { today, months } = await services.forecast.getExpectedNetWorth(2, month);

      expect(today).to.equal(11000);
      expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    } finally {
      await db.runAsync("DELETE FROM transactions WHERE description = 'Deposit'");
      await db.runAsync("DELETE FROM accounts WHERE name = 'Paired Brokerage'");
    }
  });

  it("still moves an open Savings outflow once a paid one has its leg still to come (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");
    await plan("Retirement Contributions", -500);
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE name = 'Savers Checking'), 'To brokerage', -1000, 'Investments')",
      [getCurrentDate()],
    );

    const [monthEnd] = (await services.forecast.getExpectedNetWorth(1, month)).months;

    expect(monthEnd.netWorth).to.equal(10000);
    expect(monthEnd.investment).to.equal(1500);
  });

  it("keeps a Savings outflow booked on an investment account in net worth", async () => {
    await plan("Retirement Contributions", -1000, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
  });

  it("does not take a transfer between investment accounts for a contribution's leg (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Rebalance", -800, "investment");
    await plan("Rebalance", 800, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000]);
  });

  it("does not take a non-Savings transfer booked on both sides for a contribution's leg (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Transfer", -500);
    await plan("Transfer", 500, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1500, 3000]);
  });

  it("still moves the contribution when the investment account's only other plan is income (#1835)", async () => {
    await plan("Investments", -1000);
    await plan("Income", 50, "investment");

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10050, 10100]);
    expect(months.map((m) => m.investment)).to.deep.equal([1050, 2100]);
  });

  it("moves lead months month by month, so a later withdrawal does not cancel a contribution (#1835)", async () => {
    const shown = (await services.forecast.getExpectedNetWorth(3, month)).months.map((m) => m.month);
    await once("Investments", -1000, shown[0]);
    await once("Investments", 1000, shown[1]);

    const fromToday = await services.forecast.getExpectedNetWorth(3, month);
    const [later] = (await services.forecast.getExpectedNetWorth(1, shown[2])).months;

    expect(later).to.deep.equal(fromToday.months[2]);
    expect(later.investment).to.equal(1000);
  });

  it("counts Years' cross-category contribution once, into investments and uninflated (#1835)", async () => {
    await plan("Income", 5000);
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1000, "investment");
    await services.years.updateProjectionSetting("inflation_rate", 3);

    try {
      const projection = await services.years.getDecadeProjection(5);
      const [first, second, third] = projection.projections;

      expect(second.endNetWorth - first.endNetWorth).to.equal(12 * 5000);
      expect(third.endNetWorth - second.endNetWorth).to.equal(12 * 5000);
      expect(third.investmentBalance - second.investmentBalance).to.equal(12 * 1000);
    } finally {
      await services.years.updateProjectionSetting("inflation_rate", 0);
    }
  });

  it("counts a contribution between cash accounts once and leaves it in cash (#1841)", async () => {
    await plan("Retirement Contributions", -500);
    await plan("Savings deposit", 500);

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([0, 0]);
    expect(months.map((m) => m.cash)).to.deep.equal([10000, 10000]);
  });

  it("moves only the part of a contribution its cash-account leg does not cover (#1841)", async () => {
    await plan("Retirement Contributions", -800);
    await plan("Savings deposit", 500);

    const { months } = await services.forecast.getExpectedNetWorth(2, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([300, 600]);
  });

  it("keeps Years' cash-account contribution in cash, not the investment balance (#1841)", async () => {
    await plan("Income", 5000);
    await plan("Retirement Contributions", -500);
    await plan("Savings deposit", 500);

    const projection = await services.years.getDecadeProjection(5);
    const [first, second] = projection.projections;

    expect(second.endNetWorth - first.endNetWorth).to.equal(12 * 5000);
    expect(second.investmentBalance - first.investmentBalance).to.equal(0);
  });

  it("counts a monthly contribution and a quarterly deposit once, whatever month each leg lands in (#1840)", async () => {
    const shown = (await services.forecast.getExpectedNetWorth(3, month)).months.map((m) => m.month);
    await plan("Investments", -1000);
    await services.forecast.createForecastItem({
      category: "Brokerage deposit",
      amount: 3000,
      frequency: "quarterly",
      target_month: shown[2],
      account_type: "investment",
    });

    const { months } = await services.forecast.getExpectedNetWorth(3, month);

    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000, 10000]);
    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000, 3000]);
  });

  it("still moves the contributions the quarterly deposit does not cover (#1840)", async () => {
    const shown = (await services.forecast.getExpectedNetWorth(4, month)).months.map((m) => m.month);
    await plan("Investments", -1000);
    await once("Brokerage deposit", 3000, shown[2], "investment");

    const { months } = await services.forecast.getExpectedNetWorth(4, month);

    expect(months.map((m) => m.investment)).to.deep.equal([1000, 2000, 3000, 4000]);
    expect(months.map((m) => m.netWorth)).to.deep.equal([10000, 10000, 10000, 10000]);
  });

  it("lets a deposit landing first cover the contributions that follow it (#1840)", async () => {
    const shown = (await services.forecast.getExpectedNetWorth(3, month)).months.map((m) => m.month);
    await plan("Investments", -1000);
    await once("Brokerage deposit", 3000, shown[0], "investment");

    const { months } = await services.forecast.getExpectedNetWorth(3, month);

    expect(months.map((m) => m.investment)).to.deep.equal([3000, 3000, 3000]);
    expect(months.map((m) => m.netWorth)).to.deep.equal([12000, 11000, 10000]);
  });

  it("grows Years' unpaired investment-account inflow at the investment rate (#1848)", async () => {
    await plan("Income", 5000);
    await plan("Brokerage deposit", 1000, "investment");
    await services.years.updateProjectionSetting("investment_growth_rate", 10);

    try {
      const [first, second] = (await services.years.getDecadeProjection(5)).projections;

      expect(second.investmentBalance - first.investmentBalance).to.be.closeTo(12 * 1000 + first.investmentBalance * 0.1, 0.01);
      expect(second.endNetWorth - first.endNetWorth).to.be.closeTo(12 * 6000 + first.investmentBalance * 0.1, 0.01);
    } finally {
      await services.years.updateProjectionSetting("investment_growth_rate", 0);
    }
  });

  it("puts only the part of an investment inflow above its contribution into Years' investments as new money (#1848)", async () => {
    await plan("Income", 5000);
    await plan("Investments", -1000);
    await plan("Brokerage deposit", 1500, "investment");

    const [first, second] = (await services.years.getDecadeProjection(5)).projections;

    expect(second.investmentBalance - first.investmentBalance).to.equal(12 * 1500);
    expect(second.endNetWorth - first.endNetWorth).to.equal(12 * 5500);
  });

  it("keeps an income-category inflow on an investment account as income in Years (#1848)", async () => {
    await plan("Income", 50, "investment");

    const [first, second] = (await services.years.getDecadeProjection(5)).projections;

    expect(second.investmentBalance - first.investmentBalance).to.equal(0);
  });

  it("grows a what-if scenario's investment-account inflow at the investment rate (#1848)", async () => {
    await plan("Income", 5000);
    await services.years.updateProjectionSetting("investment_growth_rate", 5);
    try {
      const scenario = await services.scenarioService.createScenario("Deposits", undefined, false, month);
      const item = await services.scenarioService.createScenarioItem(scenario.id, "Brokerage deposit", 1000, "monthly", month);
      await db.runAsync("UPDATE forecasts SET account_type = 'investment' WHERE id = ?", [item.id]);
      const [overlay] = (await services.years.getDecadeProjection(5, [scenario.id])).scenarioOverlays;

      const { projections } = await services.years.getDecadeProjection(5);
      const [, second, third] = projections;

      const grown = overlay.yearlyNetWorth[third.year] - overlay.yearlyNetWorth[second.year];
      expect(grown - (third.endNetWorth - second.endNetWorth)).to.be.greaterThan(12 * 1000 + 500);
    } finally {
      await services.years.updateProjectionSetting("investment_growth_rate", 0);
    }
  });

  it("leaves 12-month net worth unchanged by $1,000 a month into Savings", async () => {
    await plan("Investments", -1000);

    const outlook = await services.forecast.getExpectedNetWorth(13, month);

    expect(outlook.months[0].netWorth).to.equal(outlook.today);
    expect(outlook.months[12].netWorth).to.equal(outlook.today);
    expect(outlook.months[12].investment).to.equal(13000);
  });

  it("does not move this month's contribution again once it is paid", async () => {
    await plan("Investments", -1000);
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE name = 'Savers Checking'), 'To brokerage', -1000, 'Investments')",
      [getCurrentDate()],
    );

    const outlook = await services.forecast.getExpectedNetWorth(13, month);

    expect(outlook.today).to.equal(9000);
    expect(outlook.months[0].netWorth).to.equal(9000);
    expect(outlook.months[12].netWorth).to.equal(9000);
    expect(outlook.months[0].investment).to.equal(0);
    expect(outlook.months[1].investment).to.equal(1000);
  });

  it("keeps Years' planned Savings in net worth, in the investment balance", async () => {
    await plan("Income", 5000);
    await plan("Rent", -2000);
    await plan("Investments", -1000);

    const projection = await services.years.getDecadeProjection(5);
    const [first, second] = projection.projections;

    expect(second.endNetWorth - first.endNetWorth).to.equal(12 * 3000);
    expect(second.investmentBalance - first.investmentBalance).to.equal(12 * 1000);
  });

  it("keeps a what-if scenario's planned Savings in its overlay's net worth", async () => {
    await plan("Income", 5000);
    const scenario = await services.scenarioService.createScenario("Brokerage", undefined, false, month);
    await services.scenarioService.createScenarioItem(scenario.id, "Investments", -1000, "monthly", month);

    const projection = await services.years.getDecadeProjection(5, [scenario.id]);
    const [overlay] = projection.scenarioOverlays;

    for (const { year, endNetWorth } of projection.projections) {
      expect(overlay.yearlyNetWorth[year]).to.equal(endNetWorth);
    }
  });

  it("grows a what-if scenario's paired contribution as investment, as one booked on cash alone (#1835)", async () => {
    await plan("Income", 5000);
    await services.years.updateProjectionSetting("investment_growth_rate", 5);
    try {
      const cashOnly = await services.scenarioService.createScenario("Cash leg", undefined, false, month);
      await services.scenarioService.createScenarioItem(cashOnly.id, "Investments", -1000, "monthly", month);
      const paired = await services.scenarioService.createScenario("Both legs", undefined, false, month);
      await services.scenarioService.createScenarioItem(paired.id, "Investments", -1000, "monthly", month);
      const leg = await services.scenarioService.createScenarioItem(paired.id, "Brokerage deposit", 1000, "monthly", month);
      await db.runAsync("UPDATE forecasts SET account_type = 'investment' WHERE id = ?", [leg.id]);

      const [one, both] = (await services.years.getDecadeProjection(5, [cashOnly.id, paired.id])).scenarioOverlays;

      for (const year of Object.keys(one.yearlyNetWorth)) {
        expect(both.yearlyNetWorth[year]).to.be.closeTo(one.yearlyNetWorth[year], 0.01);
      }
    } finally {
      await services.years.updateProjectionSetting("investment_growth_rate", 0);
    }
  });

  it("pairs a what-if scenario's Savings outflow with the base plan's investment leg (#1835)", async () => {
    await plan("Brokerage deposit", 1000, "investment");
    const scenario = await services.scenarioService.createScenario("Cash leg", undefined, false, month);
    await services.scenarioService.createScenarioItem(scenario.id, "Investments", -1000, "monthly", month);

    const projection = await services.years.getDecadeProjection(5, [scenario.id]);
    const [overlay] = projection.scenarioOverlays;
    const [first, second, third] = projection.projections;

    expect(second.endNetWorth - first.endNetWorth).to.equal(12 * 1000);
    expect(overlay.yearlyNetWorth[third.year] - overlay.yearlyNetWorth[second.year]).to.equal(0);
  });

  it("reads Years out's today share as Home's Forecast Savings share for the same plan", async () => {
    await plan("Income", 5000);
    await plan("Rent", -2000);
    await plan("Investments", -1000);

    const projection = await services.years.getDecadeProjection(5);
    const whatIf = services.years.getSavingsWhatIf(projection, 20);
    const ratio = await services.home.getRatio(month);
    const forecastSavings = ratio.forecast.ratios.find((r) => r.categoryName === "Savings");

    expect(forecastSavings.actualPercentage).to.equal(60);
    expect(whatIf.today.share).to.equal(forecastSavings.actualPercentage);
  });
});
