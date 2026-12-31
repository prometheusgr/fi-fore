const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("Forecast totals count a positive Uncategorized plan item as income (#1589)", () => {
  let dbManager;
  let forecastService;
  let scenarioService;
  const categories = (items) => items.map((item) => `${item.category} ${item.amount}`).sort();

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-uncategorized-income"));
    ({ forecastService, scenarioService } = createTestServices(dbManager));
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Expenses', NULL), (4, 'Food', 3), (5, 'Uncategorized', NULL)
    `);
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency) VALUES
      ('Salary', 5000, 'monthly'), ('Food', -600, 'monthly'),
      ('Uncategorized', 300, 'monthly'), ('Uncategorized', -40, 'monthly'), ('', 20, 'monthly')
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("puts untagged positive items in the month's income and untagged negative ones in expenses", async () => {
    const forecast = await forecastService.getMonthlyForecast("2026-03");
    expect(categories(forecast.income.items)).to.deep.equal([" 20", "Salary 5000", "Uncategorized 300"]);
    expect(categories(forecast.expenses.items)).to.deep.equal(["Food -600", "Uncategorized -40"]);
    expect(forecast.income.total).to.equal(5320);
    expect(forecast.expenses.total).to.equal(-640);
  });

  it("counts them the same way in the summary totals", async () => {
    const summary = await forecastService.getSummary();
    expect(summary.totalIncome).to.equal(5320);
    expect(summary.totalExpenses).to.equal(-640);
  });

  it("counts a positive Uncategorized scenario item as income", async () => {
    const scenario = await scenarioService.createScenario("Side gig", "", true, "2026-03", null);
    await forecastService.createForecastItem({ category: "Uncategorized", amount: 150, frequency: "monthly", target_month: "2026-03", scenario_id: scenario.id });
    const forecast = await forecastService.getMonthlyForecast("2026-03");
    expect(categories(forecast.income.items)).to.include("Uncategorized 150");
    expect(categories(forecast.expenses.items)).to.not.include("Uncategorized 150");
  });
});
