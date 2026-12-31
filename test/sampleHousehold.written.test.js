const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { SampleHouseholdSwitch } = require("../dist/services/SampleHouseholdSwitch");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("sample household as the app reads it", () => {
  pinTimezone("America/New_York");
  let real;
  let services;

  before(async () => {
    const realPath = getTestDatabasePath("sample-household-written");
    real = DatabaseManager.getTestInstance(realPath);
    const samples = new SampleHouseholdSwitch(() => new Date(2026, 10, 20, 9));
    await samples.openSample(real, "desktop");
    services = ServiceContainer.forDatabase(samples.sampleDatabaseFor(real));
  });

  after(async () => {
    await DatabaseManager.discardSampleInstanceFor(real);
    await real.close();
    fs.rmSync(real.getDatabasePath(), { force: true });
  });

  it("opens with a check-in: last week's rows need attention", async () => {
    const checkIn = await services.get("checkInService").getCheckIn();
    expect(checkIn.newCount).to.be.greaterThan(0);
    expect(checkIn.attentionCount).to.be.greaterThan(0);
    expect(checkIn.attentionMonths[0]).to.equal("2026-11");
  });

  it("leaves nothing to review in the months before", async () => {
    const reconciliation = services.get("reconciliationService");
    for (const month of ["2026-09", "2026-10"]) {
      const result = await reconciliation.getMonthlyReconciliation(month);
      expect(result.unmatched_transactions, month).to.have.length(0);
      expect(result.unmatched_forecasts, month).to.have.length(0);
    }
  });

  it("counts payroll as income and keeps card payments out of spending", async () => {
    const result = await services.get("reconciliationService").getMonthlyReconciliation("2026-10");
    expect(result.summary.total_actual_income).to.be.closeTo(5700 + 4.4 + 26, 30);
    expect(result.transfer_transactions.length).to.equal(2);
  });

  it("has onboarding done, so Days opens instead of first run", async () => {
    expect(await services.get("userPreferenceService").hasCompletedOnboarding()).to.equal(true);
  });

  it("seeds two loan accounts with rates and payment links", async () => {
    const accounts = await services.get("accountService").getAllAccounts();
    const loanService = services.get("loanService");
    const terms = await loanService.getTermsByAccount();
    const homeLoan = accounts.find((a) => a.name === "Home Loan");
    const carLoan = accounts.find((a) => a.name === "Car Loan");
    expect(homeLoan).to.exist;
    expect(carLoan).to.exist;
    expect(terms.get(homeLoan.id)).to.exist;
    expect(terms.get(homeLoan.id).annual_rate).to.be.greaterThan(0);
    expect(terms.get(carLoan.id)).to.exist;
    expect(terms.get(carLoan.id).annual_rate).to.be.greaterThan(0);
  });

  it("seeds owned assets linked to loan accounts", async () => {
    const assets = await services.get("ownedAssetRepository").getAll();
    expect(assets).to.have.length(2);
    const house = assets.find((a) => a.kind === "home");
    const car = assets.find((a) => a.kind === "car");
    expect(house).to.exist;
    expect(house.name).to.equal("Our house");
    expect(house.loan_account_id).to.be.a("number");
    expect(car).to.exist;
    expect(car.name).to.equal("2022 Civic");
    expect(car.loan_account_id).to.be.a("number");
  });

  it("ships one what-if, Trying, with its lines (#2466)", async () => {
    const scenarios = services.get("scenarioService");
    const whatIfs = await scenarios.getAllScenarios();
    expect(whatIfs).to.have.length(1);
    expect(Boolean(whatIfs[0].is_active)).to.equal(false);
    expect(whatIfs[0].start_month > "2026-11").to.equal(true);
    const { items } = await scenarios.getScenarioWithItems(whatIfs[0].id);
    expect(items.length).to.be.greaterThan(1);
    expect(items.every((item) => item.amount < 0)).to.equal(true);
  });
});
