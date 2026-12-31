// #1836: Years' baseline counts planned Savings as saved, as Home and Where Savings leads do.

const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { getCurrentMonth } = require("../dist/utils/dateUtils");

describe("Planned Savings counts as saved on Years (#1836)", function () {
  this.timeout(30000);
  const month = getCurrentMonth();
  let app;
  let db;
  let container;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("planned-savings-totals"));
    await db.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(db);
    await container.get("budgetRuleService").ensureDefaultRuleExists();
    await db.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Totals Checking', 'cash')");
    await db.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2020-01-01', (SELECT id FROM accounts WHERE name = 'Totals Checking'), 'Opening', 10000, 'Income')",
    );
    const forecast = container.get("forecastService");
    for (const [category, amount] of [["Income", 5000], ["Rent", -2000], ["Investments", -1000]]) {
      await forecast.createForecastItem({ category, amount, frequency: "monthly", target_month: month, account_type: "cash" });
    }

    app = express();
    app.use(express.json());
    app.use(require("../dist/routes/years").default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async () => {
    await db.close();
    container.clearAll();
  });

  it("shows a later year's months saved with the planned Savings kept (#2319, #2485)", async () => {
    const nextYear = Number(month.slice(0, 4)) + 1;
    const { text } = await request(app).get(`/years/months?year=${nextYear}`);
    const january = /data-month="\d{4}-01"[\s\S]*?<\/li>/.exec(text)[0];

    expect(january).to.match(/\$5,000<\/span><span class="year-figure-sub">coming in/);
    expect(january).to.match(/\$2,000<\/span><span class="year-figure-sub">spending/);
    expect(january).to.match(/\$3,000<\/span><span class="year-figure-sub">saved/);
  });
});
