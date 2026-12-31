/**
 * #1185: does a category have a budget this month, as the rule-saved notice reports it.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2025-04";

describe("CategoryBudgetService.getCoverage (#1185)", () => {
  let dbManager;
  let services;
  let budgets;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-budget-coverage"));
    services = createTestServices(dbManager);
    budgets = services.categoryBudgetService;
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM transactions WHERE id > 0");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL),
      (2, 'Salary', 1),
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (5, 'Groceries', 4),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("is none for a spending category with no budget", async () => {
    expect(await budgets.getCoverage("Restaurants", MONTH)).to.deep.equal({ kind: "none" });
  });

  it("is budgeted with the amount as spending, positive", async () => {
    await budgets.setBudget(MONTH, { category: "Restaurants", amount: 400 });

    expect(await budgets.getCoverage("Restaurants", MONTH)).to.deep.equal({
      kind: "budgeted",
      amount: 400,
      frequency: "monthly",
      category: "Restaurants",
    });
  });

  it("is budgeted for a child of a budgeted parent, naming the parent", async () => {
    await budgets.setBudget(MONTH, { category: "Food", amount: 900 });

    expect(await budgets.getCoverage("Groceries", MONTH)).to.deep.equal({
      kind: "budgeted",
      amount: 900,
      frequency: "monthly",
      category: "Food",
    });
  });

  it("is none in a month before the budget starts", async () => {
    await budgets.setBudget(MONTH, { category: "Restaurants", amount: 400 });

    expect(await budgets.getCoverage("Restaurants", "2025-03")).to.deep.equal({ kind: "none" });
  });

  it("is paused when the budget is delayed this month", async () => {
    const item = await budgets.setBudget(MONTH, { category: "Restaurants", amount: 400 });
    await dbManager.runAsync(
      `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (${item.id}, '${MONTH}', '2025-05')`,
    );

    expect(await budgets.getCoverage("Restaurants", MONTH)).to.deep.equal({
      kind: "paused",
      category: "Restaurants",
      reason: "delayed",
    });
  });

  it("is paused when the budget is cancelled this month", async () => {
    const item = await budgets.setBudget(MONTH, { category: "Restaurants", amount: 400 });
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (${item.id}, '${MONTH}')`,
    );

    expect(await budgets.getCoverage("Restaurants", MONTH)).to.deep.equal({
      kind: "paused",
      category: "Restaurants",
      reason: "cancelled",
    });
  });

  it("is income for an income category", async () => {
    expect(await budgets.getCoverage("Salary", MONTH)).to.deep.equal({ kind: "income" });
  });
});
