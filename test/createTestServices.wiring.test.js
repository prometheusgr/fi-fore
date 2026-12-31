const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransferService } = require("../dist/services/TransferService");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const KEYS = [
  "starterOfferService",
  "categoryBudgetService",
  "transactionService",
  "reconciliationService",
  "forecastService",
  "categoryService",
  "accountService",
  "budgetRuleService",
  "scenarioService",
  "monthlySummaryService",
  "creditSpendingService",
  "userPreferenceService",
  "csvMappingService",
  "categoryRuleService",
  "categoriesPageService",
  "householdClockService",
  "getMonthlyReconciliationUseCase",
  "matchingService",
  "transactionRepo",
  "reconciliationRepo",
  "forecastRepo",
  "categoryRepo",
  "budgetRuleRepo",
  "scenarioRepo",
  "accountRepo",
  "userPreferenceRepo",
  "csvColumnMappingRepo",
  "categoryRuleRepo",
];

describe("createTestServices uses the app's wiring (#1721)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("create-test-services-wiring"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  after(async () => {
    await dbManager.close();
  });

  it("returns the same keys as before", () => {
    expect(Object.keys(services)).to.have.members(KEYS);
  });

  it("wires services the way ServiceContainer does", () => {
    expect(services.transactionService.transferService).to.be.instanceOf(TransferService);
    expect(services.forecastService.repository).to.equal(services.forecastRepo);
    expect(services.reconciliationService).to.equal(services.categoryBudgetService.reconciliationService);
  });
});
