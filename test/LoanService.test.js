// Accounts: a credit account marked as a loan keeps the rate and planned payment the household gave it (#1892).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("LoanService (#1892)", function () {
  this.timeout(15000);

  let dbManager;
  let loans;
  let forecasts;
  let accounts;
  let mortgage;
  let salary;
  let oneOff;
  let cardSpend;
  let container;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("loan-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    loans = container.get("loanService");
    forecasts = container.get("forecastService");
    accounts = container.get("accountService");
    await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (1, 'Mortgage', 'credit'), (2, 'Checking', 'cash')`);
    mortgage = await forecasts.createForecastItem({ category: "Home Mortgage", amount: -1650, frequency: "monthly" });
    salary = await forecasts.createForecastItem({ category: "Salary", amount: 5000, frequency: "monthly" });
    oneOff = await forecasts.createForecastItem({ category: "Laptop", amount: -900, frequency: "once", target_month: getCurrentMonth() });
    cardSpend = await forecasts.createForecastItem({ category: "Shopping", amount: -200, frequency: "monthly", account_type: "credit" });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("stores a loan's rate and planned payment and shows them on the account", async () => {
    await loans.saveFor(1, { annual_rate: 6.25, payment_forecast_id: mortgage.id, maturity_month: null, originated_month: null, term_years: null });

    const account = (await loans.withTerms(await accounts.getAllAccountsWithStats())).find((a) => a.id === 1);
    expect(account.loan).to.deep.equal({ account_id: 1, annual_rate: 6.25, payment_forecast_id: mortgage.id, maturity_month: null, originated_month: null, term_years: null, escrow_monthly: null });
  });

  it("keeps a loan with neither rate nor payment, so Years can say what is missing", async () => {
    await loans.saveFor(1, { annual_rate: null, payment_forecast_id: null, maturity_month: null, originated_month: null, term_years: null });

    expect((await loans.getTermsByAccount()).get(1)).to.deep.equal({ account_id: 1, annual_rate: null, payment_forecast_id: null, maturity_month: null, originated_month: null, term_years: null, escrow_monthly: null });
  });

  it("clears the loan when the account goes back to a card", async () => {
    await loans.saveFor(1, { annual_rate: 5, payment_forecast_id: null, maturity_month: null, originated_month: null, term_years: null });
    await loans.saveFor(1, null);

    expect((await loans.getTermsByAccount()).has(1)).to.equal(false);
  });

  it("rejects a rate below zero or at 100% and more", async () => {
    await expectRejected(loans.validateTerms({ annual_rate: -1, payment_forecast_id: null }), /rate/i);
    await expectRejected(loans.validateTerms({ annual_rate: 100, payment_forecast_id: null }), /rate/i);
  });

  it("offers only recurring base-plan cash outflows as the planned payment", async () => {
    const scenario = await container.get("scenarioService").createScenario("Refinance", undefined, false, getCurrentMonth());
    const whatIf = await forecasts.createForecastItem({ category: "Home Mortgage", amount: -1400, frequency: "monthly", scenario_id: scenario.id });
    const ids = (await loans.getPaymentChoices()).map((choice) => choice.id);

    expect(ids).to.include(mortgage.id);
    expect(ids).to.not.include.members([salary.id, oneOff.id, cardSpend.id, whatIf.id]);
    await expectRejected(loans.saveFor(1, { annual_rate: 5, payment_forecast_id: salary.id }), /payment/i);
  });

  it("forgets the payment when its plan item is deleted, keeping the loan", async () => {
    const gone = await forecasts.createForecastItem({ category: "Car", amount: -300, frequency: "monthly" });
    await loans.saveFor(1, { annual_rate: 4, payment_forecast_id: gone.id });
    await forecasts.deleteForecastItem(gone.id);

    expect((await loans.getTermsByAccount()).get(1)).to.deep.equal({ account_id: 1, annual_rate: 4, payment_forecast_id: null, maturity_month: null, originated_month: null, term_years: null, escrow_monthly: null });
  });
});

async function expectRejected(promise, pattern) {
  try {
    await promise;
  } catch (error) {
    expect(error.message).to.match(pattern);
    return;
  }
  throw new Error("expected a rejection");
}
