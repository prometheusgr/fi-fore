// Expected net worth month by month from the monthly forecast (#1170).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const START = "2026-03";

describe("ForecastService - expected net worth from the monthly forecast", () => {
  let dbManager;
  let forecastService;
  let accountService;
  let scenarioService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-expected-net-worth"),
    );
    ({ forecastService, accountService, scenarioService } = createTestServices(dbManager));
    await accountService.createAccount("Worth Checking", "cash");
    await accountService.createAccount("Worth Card", "credit");
    await accountService.createAccount("Worth Brokerage", "investment");
    const insert = "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)";
    await dbManager.runAsync(insert, ["2026-02-10", "Worth Checking", "Pay", 5000, "Income"]);
    await dbManager.runAsync(insert, ["2026-02-11", "Worth Card", "Shop", -300, "Shopping"]);
    await dbManager.runAsync(insert, ["2026-02-12", "Worth Brokerage", "Deposit", 2000, "Invest"]);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("UPDATE scenarios SET is_active = 0");
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    for (const f of await forecastService.getAllForecastItems()) {
      await forecastService.deleteForecastItem(f.id);
    }
  });

  const changes = async () => {
    const outlook = await forecastService.getExpectedNetWorth(13, START);
    return outlook.months.map((m) => m.netWorth - outlook.today);
  };

  it("starts from today's balances, credit owed negative", async () => {
    const outlook = await forecastService.getExpectedNetWorth(13, START);
    const totals = await accountService.getBalanceTotalsByType();

    expect(outlook.today).to.equal(totals.total);
    expect(outlook.today).to.equal(6700);
    expect(outlook.months).to.have.length(13);
    expect(outlook.months[0].month).to.equal(START);
    expect(outlook.months[12].month).to.equal("2027-03");
  });

  it("counts a one-time item in its month only", async () => {
    await forecastService.createForecastItem({ category: "Tax", amount: -3200, frequency: "once", target_month: "2026-05" });

    const deltas = await changes();

    expect(deltas.slice(0, 3)).to.deep.equal([0, 0, -3200]);
    expect(deltas[12]).to.equal(-3200);
  });

  it("counts a yearly item once in its month", async () => {
    await forecastService.createForecastItem({ category: "Insurance", amount: -600, frequency: "yearly", target_month: "2026-06" });

    const deltas = await changes();

    expect(deltas[2]).to.equal(0);
    expect(deltas[3]).to.equal(-600);
    expect(deltas[12]).to.equal(-600);
  });

  it("lands a delayed occurrence in its to-month", async () => {
    const rent = await forecastService.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", target_month: START });
    await forecastService.delayForecast(rent.id, "2026-04", "2026-06");

    const deltas = await changes();

    expect(deltas.slice(0, 4)).to.deep.equal([-1000, -1000, -2000, -4000]);
  });

  it("leaves a cancelled occurrence out", async () => {
    const rent = await forecastService.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", target_month: START });
    await forecastService.cancelForecast(rent.id, "2026-04", false);

    const deltas = await changes();

    expect(deltas.slice(0, 3)).to.deep.equal([-1000, -1000, -2000]);
  });

  it("counts an active scenario's items and leaves an inactive one's out, as Months › Cash does", async () => {
    const make = async (active) => {
      const scenario = await scenarioService.createScenario(
        `Worth ${active}-${Date.now()}-${Math.random()}`, "", active, START, null,
      );
      return forecastService.createForecastItem(
        { category: "Scenario Spend", amount: active ? -100 : -999, frequency: "monthly", target_month: START, scenario_id: scenario.id, forecast_type: "transaction", account_type: "cash" },
      );
    };
    await make(true);
    await make(false);

    const deltas = await changes();

    expect(deltas.slice(0, 2)).to.deep.equal([-100, -200]);
  });

  it("keeps credit and investment on their own plan lines", async () => {
    await forecastService.createForecastItem(
      { category: "Card Spend", amount: -50, frequency: "monthly", target_month: START, forecast_type: "transaction", account_type: "credit" },
    );

    const outlook = await forecastService.getExpectedNetWorth(13, START);
    const first = outlook.months[0];

    expect(first.credit).to.equal(-350);
    expect(first.investment).to.equal(2000);
    expect(first.cash + first.credit + first.investment).to.equal(first.netWorth);
  });
});
