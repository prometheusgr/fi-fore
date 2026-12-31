// A category paid by a matched one-off plan item reads its plan, in Trends and the month in review (#2680).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("MonthTrendsService: one-off plan items (#2680)", function () {
  this.timeout(30000);
  pinTimezone("UTC");
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-trends-one-off"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12", getTimeZone: async () => null });
    await db.runAsync("INSERT INTO categories (name) VALUES ('Pet sitting')");
    await services.get("accountService").createAccount("OneOff Checking", "cash");
    await services.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-11-20,Sitter,-118.00,OneOff Checking,Pet sitting,1482.00"].join("\n"),
    );
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type, notes, target_month) VALUES ('Pet sitting', -118, 'once', 'cash', 'Sitter', '2026-11')",
    );
    const forecastId = (await db.allAsync("SELECT id FROM forecasts WHERE notes = 'Sitter'"))[0].id;
    const charge = (await db.allAsync("SELECT id FROM transactions WHERE description = 'Sitter'"))[0];
    await services.get("reconciliationService").createMatch(forecastId, charge.id);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("plans a matched one-off in a category with no bucket, as its spend lands in Wants", async () => {
    const figures = await services.get("monthTrendsService").getMonthFigures(["2026-11"]);
    const sitting = figures.categories.find((row) => row.category === "Pet sitting");
    expect(sitting.months[0]).to.deep.include({ actual: 118, plan: 118 });
  });
});
