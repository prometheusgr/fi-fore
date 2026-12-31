// Accounts' answer card counts what Year › Cash starts from (#2469): one net worth, whichever page reads it.
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { formatMonthDisplay } = require("../dist/utils/dateUtils");

const TODAY = "2026-12-16";

describe("AccountsPageService (#2469)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;

  const addTxn = (accountId, date, amount) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')", [date, accountId, amount]);

  before(async function () {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accounts-page-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    const accounts = container.get("accountService");
    const checking = (await accounts.createAccount("Checking", "cash")).accountId;
    const card = (await accounts.createAccount("Visa", "credit")).accountId;
    const mortgage = (await accounts.createAccount("Mortgage", "credit")).accountId;
    const brokerage = (await accounts.createAccount("Brokerage", "investment")).accountId;
    const old = (await accounts.createAccount("Old Savings", "cash")).accountId;
    await addTxn(checking, "2026-11-01", 5000);
    await addTxn(card, "2026-12-01", -420.5);
    await addTxn(brokerage, "2026-10-01", 12000);
    await addTxn(old, "2026-01-05", 10);
    await addTxn(old, "2026-02-05", -10);
    await dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-11-30', -150000)", [mortgage]);
    await container.get("loanService").saveFor(mortgage, { annual_rate: 6, payment_forecast_id: null });
    await accounts.closeAccount(old, "2026-03-01", { acknowledgeBalance: true });
  });

  after(async function () {
    clock.restore();
    await dbManager.close();
  });

  it("nets what Year › Cash starts from, a loan in the Loans group and out of Cards", async function () {
    const page = await container.get("accountsPageService").build({ show: "all", q: "", today: TODAY });
    const [year] = (await container.get("decadeProjectionService").getDecadeProjection(5)).projections;

    expect(page.answer.netWorth).to.be.closeTo(year.startNetWorth, 0.005);
    expect(page.answer.own).to.be.closeTo(17000, 0.005);
    expect(page.answer.owe).to.be.closeTo(150420.5, 0.005);
    expect(page.groups.map((g) => [g.kind, g.total])).to.deep.equal([
      ["cash", 5000],
      ["cards", -420.5],
      ["loans", -150000],
      ["investment", 12000],
    ]);
    expect(page.closed.map((r) => r.name)).to.deep.equal(["Old Savings"]);
  });

  it("pays a loan down by year on its page as Year › Cash does, after the payment matched since its statement (#2472)", async function () {
    const accounts = container.get("accountService");
    const checking = (await accounts.getAllAccounts()).find((a) => a.name === "Checking").id;
    const car = (await accounts.createAccount("Car loan", "credit")).accountId;
    await dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-11-30', -10000)", [car]);
    const payment = await container.get("forecastService").createForecastItem({ category: "Loans", notes: "Car payment", amount: -500, frequency: "monthly" });
    await container.get("loanService").saveFor(car, { annual_rate: 12, payment_forecast_id: payment.id });
    await addTxn(checking, "2026-12-03", -500);
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) SELECT ?, id, 'manual' FROM transactions WHERE account_id = ? AND date = '2026-12-03'",
      [payment.id, checking],
    );

    const page = await container.get("accountsPageService").buildAccount({ accountId: car, today: TODAY });
    const projection = await container.get("decadeProjectionService").getDecadeProjection(5);
    const year = projection.loans.find((loan) => loan.accountId === car);

    expect(page.reading).to.equal("You owe about $9,600 after the Dec 3 payment of $500 ($100 interest, $400 off the loan). The Nov 30 statement said $10,000.00.");
    expect(page.loan.years.map((y) => y.owed)).to.deep.equal(year.yearEnd.slice(0, page.loan.years.length).map(Math.abs));
    expect(page.loan.payoff).to.equal(`At 12% and $500 a month it's paid off around ${formatMonthDisplay(year.paidOffMonth)}.`);
  });

  it("builds one account's page with its statements, and nothing for an unknown id (#2470)", async function () {
    const service = container.get("accountsPageService");
    const accounts = await container.get("accountService").getAllAccounts();
    const mortgage = accounts.find((a) => a.name === "Mortgage").id;

    const page = await service.buildAccount({ accountId: mortgage, today: TODAY });

    expect(page.row.name).to.equal("Mortgage");
    expect(page.kindLabel).to.equal("Loans");
    expect(page.statements.map((s) => [s.date, s.balance])).to.deep.equal([["2026-11-30", -150000]]);
    expect(page.reading).to.equal("You owe $150,000.00 on Mortgage. That's from the Nov 30 statement.");
    expect(await service.buildAccount({ accountId: 99999, today: TODAY })).to.equal(null);
  });

  it("gives a card's page its months, this month's categories with their buckets, and a payment planned by hand (#2471)", async function () {
    const accounts = container.get("accountService");
    const visa = (await accounts.getAllAccounts()).find((a) => a.name === "Visa").id;
    await accounts.createAccount("Amex", "credit");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-12-05', ?, 'Grocer', -80, 'Groceries')", [visa]);
    await addTxn(visa, "2026-11-10", -200);
    await addTxn(visa, "2026-11-25", 300);
    const forecasts = container.get("forecastService");
    await forecasts.createForecastItem({ category: "Transfers", notes: "Credit Card Payment, Visa", amount: -400, frequency: "once", target_month: "2026-12", account_type: "cash" });
    await forecasts.createForecastItem({ category: "Transfers", notes: "Credit Card Payment, Amex", amount: -900, frequency: "once", target_month: "2026-12", account_type: "cash" });

    const page = await container.get("accountsPageService").buildAccount({ accountId: visa, today: TODAY });

    expect(page.card.months.slice(2, 4).map((m) => [m.month, m.spent, m.paid])).to.deep.equal([
      ["2026-11", 200, 300],
      ["2026-12", 500.5, 0],
    ]);
    expect(page.card.categories.map((c) => [c.name, c.amount])).to.deep.equal([
      ["Misc", 420.5],
      ["Groceries", 80],
    ]);
    expect(page.card.categories.find((c) => c.name === "Groceries").bucket).to.equal("Needs");
    expect(page.facts[1]).to.deep.include({ label: "Spent in December", value: "$500.50", note: "so far, 2 charges" });
    expect(page.reading).to.match(/^You owe \$400\.50\. The next payment, \$400\.00, is the one you planned by hand for December\./);
    expect(page.card.months[3].planned).to.equal(400);
  });

  it("counts a payment planned by hand as the projection does: not one in a what-if that is off (#2471)", async function () {
    const visa = (await container.get("accountService").getAllAccounts()).find((a) => a.name === "Visa").id;
    const scenario = await container.get("scenarioService").createScenario("Pay it off", undefined, false, "2027-01");
    await container.get("scenarioService").createScenarioItem(scenario.id, "Transfers", -999, "once", "2027-01", "Credit Card Payment, Visa");

    const page = await container.get("accountsPageService").buildAccount({ accountId: visa, today: TODAY });

    expect(page.card.months.find((m) => m.month === "2027-01").planned).to.equal(0);
  });

  it("drops a payment planned by hand from its month once it is paid, keeping the one still to pay (#2471)", async function () {
    const visa = (await container.get("accountService").getAllAccounts()).find((a) => a.name === "Visa").id;
    const checking = (await container.get("accountService").getAllAccounts()).find((a) => a.name === "Checking").id;
    const forecasts = container.get("forecastService");
    const paidOne = await forecasts.createForecastItem({ category: "Transfers", notes: "Credit Card Payment, Visa", amount: -50, frequency: "once", target_month: "2027-02", account_type: "cash" });
    await forecasts.createForecastItem({ category: "Transfers", notes: "Credit Card Payment, Visa", amount: -70, frequency: "once", target_month: "2027-02", account_type: "cash" });
    await addTxn(checking, "2027-02-01", -50);
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) SELECT ?, id, 'manual' FROM transactions WHERE account_id = ? AND date = '2027-02-01'",
      [paidOne.id, checking],
    );

    const page = await container.get("accountsPageService").buildAccount({ accountId: visa, today: "2027-02-16" });

    expect(page.card.months.find((m) => m.month === "2027-02").planned).to.equal(70);
  });
});
