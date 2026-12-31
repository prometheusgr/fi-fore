/**
 * #1185 (the #368 signal): a rule plus a category budget keeps a later import of the same
 * merchant out of Needs Review, and the saved-rule notice reports that coverage.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2026-10";

describe("Rule plus budget covers a repeat merchant (#1185)", () => {
  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("rule-budget-coverage"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await services.categoryService.createCategory("Restaurants", null, 0);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const openDescriptions = async () =>
    (await services.reconciliationService.getMonthlyReconciliation(MONTH)).unmatched_transactions.map(
      (t) => t.description,
    );

  it("an import row matching the rule arrives covered and absent from Needs Review", async () => {
    const restaurants = (await services.categoryService.getAllCategories()).find(
      (c) => c.name === "Restaurants",
    );
    await services.categoryRuleService.saveAndApply("chipotle", restaurants.id);
    await services.categoryBudgetService.setBudget(MONTH, { category: "Restaurants", amount: 400 });

    await services.transactionService.importTransactions(
      [
        "Date,Account,Description,Amount,Category",
        `${MONTH}-03,Checking,CHIPOTLE 1234,-12.50,Merchandise`,
        `${MONTH}-04,Checking,Shell Oil,-30.00,Gas Stations`,
      ].join("\n"),
    );

    const open = await openDescriptions();
    expect(open).to.not.include("CHIPOTLE 1234");
    expect(open).to.include("Shell Oil");
    expect(await services.categoryBudgetService.getCoverage("Restaurants", MONTH)).to.include({
      kind: "budgeted",
    });
  });

  it("without the budget the same row needs review", async () => {
    const restaurants = (await services.categoryService.getAllCategories()).find(
      (c) => c.name === "Restaurants",
    );
    await services.categoryRuleService.saveAndApply("chipotle", restaurants.id);

    await services.transactionService.importTransactions(
      ["Date,Account,Description,Amount,Category", `${MONTH}-03,Checking,CHIPOTLE 1234,-12.50,Merchandise`].join("\n"),
    );

    expect(await openDescriptions()).to.include("CHIPOTLE 1234");
    expect(await services.categoryBudgetService.getCoverage("Restaurants", MONTH)).to.deep.equal({
      kind: "none",
    });
  });
});
