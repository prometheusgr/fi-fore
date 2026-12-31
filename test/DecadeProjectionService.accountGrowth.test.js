// Year grows each account at its own rate, else its kind's default (#2580); the totals are the sum of the accounts.

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - a growth rate per account (#2580)", function () {
  this.timeout(30000);
  let db;
  let years;
  let accounts;
  let forecast;
  const ids = {};

  const addTxn = (accountId, date, amount) =>
    db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')", [date, accountId, amount]);

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("decade-account-growth"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    years = container.get("decadeProjectionService");
    accounts = container.get("accountService");
    forecast = container.get("forecastService");
    ids.checking = (await accounts.createAccount("Checking", "cash")).accountId;
    ids.savings = (await accounts.createAccount("Savings", "cash")).accountId;
    ids.brokerage = (await accounts.createAccount("Brokerage", "investment")).accountId;
    for (let i = 1; i <= 5; i++) await addTxn(ids.checking, `2026-0${i}-01`, 2000);
    await addTxn(ids.savings, "2026-01-02", 20000);
    await addTxn(ids.brokerage, "2026-01-03", 50000);
    await years.updateProjectionSetting("inflation_rate", 0);
    await years.updateProjectionSetting("income_growth_rate", 0);
  });

  after(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM forecasts");
    await db.runAsync("UPDATE accounts SET growth_rate = NULL");
  });

  const indexOf = (projection, id) => projection.accountLedger.accounts.findIndex((a) => a.accountId === id);

  it("with no rates of their own, grows cash at Savings interest and investments at Investments growth, as before", async () => {
    const projection = await years.getDecadeProjection(5);
    const [start, next] = projection.projections;
    expect(next.cashBalance).to.be.closeTo(start.cashBalance * 1.04, 1e-6);
    expect(next.investmentBalance).to.be.closeTo(start.investmentBalance * 1.07, 1e-6);
    expect(projection.accountLedger.accounts.every((a) => a.isDefault)).to.equal(true);
  });

  it("grows each account at its own rate, and the totals are the sum of the accounts", async () => {
    await accounts.setGrowthRate(ids.checking, 0.1);
    await accounts.setGrowthRate(ids.brokerage, 6);
    const projection = await years.getDecadeProjection(5);
    const [start, next] = projection.projections;
    const at = (row, id) => row.accountBalances[indexOf(projection, id)];

    expect(at(start, ids.checking)).to.be.closeTo(10000, 1e-6);
    expect(at(next, ids.checking)).to.be.closeTo(10010, 1e-6);
    expect(at(next, ids.savings)).to.be.closeTo(20800, 1e-6);
    expect(at(next, ids.brokerage)).to.be.closeTo(53000, 1e-6);
    expect(next.accountGrowth[indexOf(projection, ids.checking)]).to.be.closeTo(10, 1e-6);
    expect(next.savingsInterest).to.be.closeTo(810, 1e-6);
    expect(next.investmentGrowth).to.be.closeTo(3000, 1e-6);

    for (const row of projection.projections) {
      const sumOf = (type) => projection.accountLedger.accounts.reduce((sum, a, i) => (a.accountType === type ? sum + row.accountBalances[i] : sum), 0);
      expect(row.cashBalance).to.be.closeTo(sumOf("cash"), 1e-6);
      expect(row.investmentBalance).to.be.closeTo(sumOf("investment"), 1e-6);
      expect(row.endNetWorth).to.be.closeTo(sumOf("cash") + sumOf("investment") + row.creditBalance + row.loanBalance, 1e-6);
    }
  });

  it("lands the plan's surplus in the busiest cash account, so it compounds at that account's rate", async () => {
    await accounts.setGrowthRate(ids.checking, 0);
    await accounts.setGrowthRate(ids.savings, 0);
    await accounts.setGrowthRate(ids.brokerage, 0);
    await forecast.createForecastItem({ category: "Salary", amount: 1000, frequency: "monthly", account_type: "cash" });
    const projection = await years.getDecadeProjection(5);
    const [start, next] = projection.projections;
    const at = (row, id) => row.accountBalances[indexOf(projection, id)];

    expect(at(next, ids.checking) - at(start, ids.checking)).to.be.closeTo(12000, 1e-6);
    expect(at(next, ids.savings)).to.be.closeTo(at(start, ids.savings), 1e-6);
  });

  it("refuses a rate outside 0 to 20% and a rate on a card", async () => {
    const card = (await accounts.createAccount("Card", "credit")).accountId;
    await accounts.setGrowthRate(ids.checking, null);
    for (const rate of [-1, 21, Number.NaN]) {
      let failed = null;
      await accounts.setGrowthRate(ids.checking, rate).catch((error) => (failed = error));
      expect(failed, String(rate)).to.have.property("statusCode", 400);
    }
    let refused = null;
    await accounts.setGrowthRate(card, 2).catch((error) => (refused = error));
    expect(refused).to.have.property("statusCode", 400);
  });

  it("refuses a rate on a closed account", async () => {
    const old = (await accounts.createAccount("Old Savings", "cash")).accountId;
    await accounts.closeAccount(old, "2026-01-01", { acknowledgeBalance: true });
    let refused = null;
    await accounts.setGrowthRate(old, 2).catch((error) => (refused = error));
    expect(refused).to.have.property("statusCode", 400);
    await db.runAsync("DELETE FROM accounts WHERE id = ?", [old]);
  });

  it("a what-if grows on the same accounts, each at its own rate", async () => {
    await accounts.setGrowthRate(ids.checking, 0);
    await accounts.setGrowthRate(ids.savings, 0);
    await accounts.setGrowthRate(ids.brokerage, 0);
    const scenarioId = (await ServiceContainer.forDatabase(db).get("scenarioService").createScenario("Bonus", undefined, false, "2026-01")).id;
    await forecast.createForecastItem({ category: "Bonus", amount: 1000, frequency: "monthly", account_type: "cash", scenario_id: scenarioId });
    const projection = await years.getDecadeProjection(5, [scenarioId]);
    const [overlay] = projection.scenarioOverlays;
    const year = projection.years[1];
    expect(overlay.yearlyNetWorth[year] - projection.projections[1].endNetWorth).to.be.closeTo(12000, 1e-6);
  });

  it("Where Savings leads and what-ifs grow on the same accounts", async () => {
    await accounts.setGrowthRate(ids.checking, 0.1);
    await forecast.createForecastItem({ category: "Salary", amount: 5000, frequency: "monthly", account_type: "cash" });
    await forecast.createForecastItem({ category: "Rent", amount: -3000, frequency: "monthly", account_type: "cash" });
    const projection = await years.getDecadeProjection(5);
    const atToday = years.getSavingsWhatIf(projection, 40);
    expect(atToday.relation).to.equal("at");
    expect(atToday.standard.endNetWorth).to.be.closeTo(projection.projections[5].endNetWorth, 1e-6);
  });
});
