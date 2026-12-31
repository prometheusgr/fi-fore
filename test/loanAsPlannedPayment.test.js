// Months and Home move a loan by its planned payment, not as a card (#2149).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { addMonths, getCurrentDate, getCurrentMonth } = require("../dist/utils/dateUtils");

describe("A loan moves by its planned payment, not as a card (#2149)", function () {
  this.timeout(30000);

  const today = getCurrentDate();
  const thisMonth = getCurrentMonth();
  let dbManager;
  let dbPath;
  let container;
  let carPayment;
  const ids = {};

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  async function addTx(account, date, amount, description, category) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, ?)",
      [date, ids[account], description, amount, category],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function paidFrom(from, to, date, amount) {
    const out = await addTx(from, date, -amount, "Loan payment", "Loans");
    const into = await addTx(to, date, amount, "Payment received", "Loans");
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  const markLoan = () => container.get("loanService").saveFor(ids["Car loan"], { annual_rate: 0, payment_forecast_id: carPayment.id });
  const markCard = () => container.get("loanService").saveFor(ids["Car loan"], null);
  const loanIsInferred = async () =>
    (await container.get("cardPaymentPatternService").getProjectionBases(today)).bases.some(
      (basis) => basis.pattern.cardAccountId === ids["Car loan"],
    );

  before(async () => {
    dbPath = getTestDatabasePath("loan-as-planned-payment");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    await addAccount("Checking", "cash");
    await addAccount("Car loan", "credit");
    await addTx("Checking", `${addMonths(thisMonth, -6)}-01`, 20000, "Opening", "Income");
    await addTx("Car loan", `${addMonths(thisMonth, -6)}-01`, -24000, "Opening balance", "Loans");
    for (let back = 4; back >= 1; back--) await paidFrom("Checking", "Car loan", `${addMonths(thisMonth, -back)}-03`, 500);
    carPayment = await container
      .get("forecastService")
      .createForecastItem({ category: "Loans", notes: "Car payment", amount: -500, frequency: "monthly", account_type: "cash" });
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      await container.get("decadeProjectionService").updateProjectionSetting(key, 0);
    }
  });

  afterEach(markCard);

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("infers a card payment habit for a credit account paid monthly from checking", async () => {
    expect(await loanIsInferred()).to.equal(true);
  });

  it("infers none once the account is marked a loan", async () => {
    await markLoan();
    expect(await loanIsInferred()).to.equal(false);
  });

  it("pays a loan down by its planned payment less interest in each month after this one", async () => {
    await markLoan();
    const projection = await container.get("forecastService").getForecastProjection(4, thisMonth);
    const credit = projection.monthlyNetForecastByType.credit ?? {};
    expect(credit[thisMonth] ?? 0).to.equal(0);
    for (const month of projection.months.slice(1)) expect(credit[month], month).to.equal(500);
    expect(projection.cardPayments ?? []).to.deep.equal([]);
  });

  it("charges the loan's interest before the payment comes off", async () => {
    await container.get("loanService").saveFor(ids["Car loan"], { annual_rate: 6, payment_forecast_id: carPayment.id });
    const projection = await container.get("forecastService").getForecastProjection(3, thisMonth);
    const owed = 24000 - 4 * 500;
    expect(projection.monthlyNetForecastByType.credit[projection.months[1]]).to.equal(500 - Math.round(owed * 0.005 * 100) / 100);
  });

  it("holds a credit account with no loan terms at its balance, as a card", async () => {
    const projection = await container.get("forecastService").getForecastProjection(3, thisMonth);
    const credit = projection.monthlyNetForecastByType.credit ?? {};
    expect(projection.months.slice(1).map((month) => credit[month] ?? 0)).to.deep.equal([0, 0]);
  });

  it("agrees on next December's net worth between Years and Home with a loan present", async () => {
    await markLoan();
    const years = await container.get("decadeProjectionService").getDecadeProjection(5);
    const monthsLeft = 12 - Number(thisMonth.slice(5)) + 1;
    const home = await container.get("forecastService").getExpectedNetWorth(monthsLeft, thisMonth);
    const december = home.months[home.months.length - 1];
    expect(years.projections[0].endNetWorth).to.be.closeTo(december.netWorth, 0.005);
    expect(years.projections[0].loanBalance).to.equal(-(24000 - 4 * 500) + 500 * (monthsLeft - 1));
  });
});
