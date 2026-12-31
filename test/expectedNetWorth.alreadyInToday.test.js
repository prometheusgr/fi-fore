// #1388: a plan item already paid this month is in today's balance, so the projection must not add it again.

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { getCurrentMonth, getCurrentDate } = require("../dist/utils/dateUtils");

describe("Projections start from what is still to come this month (#1388)", function () {
  this.timeout(30000);
  const month = getCurrentMonth();
  const today = getCurrentDate();
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("already-in-today"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    services = {
      forecast: container.get("forecastService"),
      reconciliation: container.get("reconciliationService"),
    };
    await db.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Headed Checking', 'cash'), ('Headed Card', 'credit')");
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2020-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Headed Checking')) ORDER BY name = 'Headed Checking' DESC, id LIMIT 1), 'Opening', 10000, 'Income')",
    );
  });

  after(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM reconciliation_matches");
    await db.runAsync("DELETE FROM transactions WHERE description <> 'Opening'");
    await db.runAsync("DELETE FROM forecasts");
  });

  const payRent = async (account = "Headed Checking") => {
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'Landlord', -1800, 'Rent')",
      [today, account],
    );
  };

  it("does not take a paid but unmatched Rent off the month end again", async () => {
    await services.forecast.createForecastItem({ category: "Rent", amount: -1800, frequency: "monthly", target_month: month });
    await payRent();

    const outlook = await services.forecast.getExpectedNetWorth(13, month);

    expect(outlook.today).to.equal(8200);
    expect(outlook.months[0].netWorth).to.equal(8200);
    expect(outlook.months[12].netWorth).to.equal(8200 - 12 * 1800);
  });

  it("does not take a matched Rent off a second time either", async () => {
    const { id } = await services.forecast.createForecastItem({ category: "Rent", amount: -1800, frequency: "monthly", target_month: month });
    await payRent();
    const [{ id: txn }] = await db.allAsync("SELECT id FROM transactions WHERE description = 'Landlord'");
    await db.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month) VALUES (?, ?, 'manual', ?, ?)",
      [id, txn, month, month],
    );

    const outlook = await services.forecast.getExpectedNetWorth(2, month);

    expect(outlook.months[0].netWorth).to.equal(8200);
    expect(outlook.months[1].netWorth).to.equal(6400);
  });

  it("still counts a plan item nothing has paid yet", async () => {
    await services.forecast.createForecastItem({ category: "Rent", amount: -1800, frequency: "monthly", target_month: month });

    const outlook = await services.forecast.getExpectedNetWorth(1, month);

    expect(outlook.months[0].netWorth).to.equal(10000 - 1800);
  });

  it("keeps a credit card charge on the credit line", async () => {
    await services.forecast.createForecastItem({ category: "Rent", amount: -1800, frequency: "monthly", target_month: month, account_type: "credit" });
    await payRent("Headed Card");

    const outlook = await services.forecast.getExpectedNetWorth(1, month);

    expect(outlook.months[0].credit).to.equal(-1800);
    expect(outlook.months[0].cash).to.equal(10000);
  });
});
