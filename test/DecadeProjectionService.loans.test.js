// Years: a loan falls by its planned payment less interest; cards are held at their balance (#1892).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - loans and cards (#1892)", function () {
  this.timeout(15000);

  const month = getCurrentMonth();
  const monthsAfterThis = 12 - Number(month.slice(5));
  let dbManager;
  let container;
  let years;
  let loans;
  let forecasts;
  let carPayment;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("decade-loans"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    years = container.get("decadeProjectionService");
    loans = container.get("loanService");
    forecasts = container.get("forecastService");
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'), (2, 'Visa', 'credit'), (3, 'Car loan', 'credit')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05', 1, 'Pay', 10000, 'Income'),
      ('2026-01-06', 2, 'Shop', -500, 'Shopping'),
      ('2026-01-07', 3, 'Opening balance', -24000, 'Loans')
    `);
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await years.updateProjectionSetting(key, 0);
    }
    await forecasts.createForecastItem({ category: "Salary", amount: 3000, frequency: "monthly" });
    carPayment = await forecasts.createForecastItem({ category: "Loans", notes: "Car payment", amount: -500, frequency: "monthly" });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await loans.saveFor(3, { annual_rate: 0, payment_forecast_id: carPayment.id });
  });

  it("pays the loan down by its planned payment after this month, then twelve payments a year", async () => {
    const projection = await years.getDecadeProjection(10);
    const [current, next] = projection.projections;

    expect(current.loanBalance).to.equal(-24000 + 500 * monthsAfterThis);
    expect(next.loanBalance).to.equal(current.loanBalance + 6000);
    expect(current.creditBalance).to.equal(-500);
    expect(projection.cardBalance).to.equal(-500);
    expect(next.endNetWorth).to.equal(next.cashBalance + next.investmentBalance + next.creditBalance + next.loanBalance);
  });

  it("stops at zero and keeps the payment in cash once the loan is paid off", async () => {
    const projection = await years.getDecadeProjection(10);
    const rows = projection.projections;
    const last = rows[rows.length - 1];
    const before = rows[rows.length - 2];

    expect(last.loanBalance).to.equal(0);
    expect(last.cashBalance - before.cashBalance).to.equal(36000);
    expect(projection.loans[0].paidOffMonth).to.match(/^\d{4}-\d{2}$/);
  });

  it("holds a loan with no rate at its balance and names what is missing", async () => {
    await loans.saveFor(3, { annual_rate: null, payment_forecast_id: carPayment.id });

    const projection = await years.getDecadeProjection(5);

    expect(projection.projections.map((row) => row.loanBalance)).to.deep.equal(Array(6).fill(-24000));
    expect(projection.loans[0]).to.include({ name: "Car loan" });
    expect(projection.loans[0].missing).to.deep.equal(["rate"]);
  });

  it("treats an account with no loan terms as a card, held at its balance", async () => {
    await loans.saveFor(3, null);

    const projection = await years.getDecadeProjection(5);

    expect(projection.loans).to.deep.equal([]);
    expect(projection.cardBalance).to.equal(-24500);
    expect(projection.projections.every((row) => row.creditBalance === -24500 && row.loanBalance === 0)).to.equal(true);
  });

  it("projects the standard Savings share and a scenario overlay through the same loan path", async () => {
    const projection = await years.getDecadeProjection(10);
    const last = projection.projections[projection.projections.length - 1];
    const todayShare = ((36000 - 6000) / 36000) * 100;

    expect(years.getSavingsWhatIf(projection, todayShare).standard.endNetWorth).to.be.closeTo(last.endNetWorth, 0.01);

    const scenario = await container.get("scenarioService").createScenario("Nothing new", undefined, false, month);
    const withOverlay = await years.getDecadeProjection(10, [scenario.id]);
    const overlay = withOverlay.scenarioOverlays[0].yearlyNetWorth;
    expect(overlay[last.year]).to.be.closeTo(last.endNetWorth, 0.01);
  });
});
