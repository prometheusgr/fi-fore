const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Import result counts rows that still need a category (#756)", () => {
  let dbManager;
  let services;
  let service;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("import-uncategorized-count"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    service = services.transactionService;
    await services.categoryService.createCategory("Groceries", null, 0);
    const groceries = (await services.categoryService.getAllCategories()).find(
      (c) => c.name === "Groceries",
    );
    await services.categoryRuleService.addRule("vons #2103", groceries.id);
    const rules = await services.budgetRuleService.getActiveBudgetRule();
    const needs = rules.categories.find((c) => c.name === "Needs");
    await services.budgetRuleService.setCategoryRuleMapping(groceries.id, needs.id);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const csv = (...rows) =>
    ["Date,Account,Description,Amount,Category", ...rows].join("\n");

  it("importTransactions counts rows no rule filed and no bucket covers, with their date range", async () => {
    const result = await service.importTransactions(
      csv(
        "2026-10-01,Checking,VONS #2103,-41.20,Uncategorized",
        "2026-10-05,Checking,Mystery Shop,-30.00,Uncategorized",
        "2026-10-09,Checking,Other Shop,-12.00,Uncategorized",
      ),
    );

    expect(result.categorizedByRules).to.equal(1);
    expect(result.uncategorized).to.equal(2);
    expect(result.importedFrom).to.equal("2026-10-01");
    expect(result.importedTo).to.equal("2026-10-09");
  });

  it("importTransactions ignores older uncategorized rows already stored", async () => {
    await service.importTransactions(
      csv("2026-09-01,Checking,Old Shop,-5.00,Uncategorized"),
    );

    const result = await service.importTransactions(
      csv("2026-10-05,Checking,Mystery Shop,-30.00,Uncategorized"),
    );

    expect(result.uncategorized).to.equal(1);
    expect(result.importedFrom).to.equal("2026-10-05");
    expect(result.importedTo).to.equal("2026-10-05");
  });

  it("importTransactions counts zero when every row carries a bucketed category", async () => {
    const result = await service.importTransactions(
      csv(
        "2026-10-01,Checking,Corner Store,-41.20,Groceries",
        "2026-10-02,Checking,Other Store,-9.00,Groceries",
      ),
    );

    expect(result.uncategorized).to.equal(0);
  });

  it("importTransactionsSkipDuplicates counts uncategorized rows it inserted", async () => {
    const result = await service.importTransactionsSkipDuplicates(
      csv("2026-10-05,Checking,Mystery Shop,-30.00,Uncategorized"),
    );

    expect(result.uncategorized).to.equal(1);
    expect(result.importedFrom).to.equal("2026-10-05");
  });

  it("importNormalizedTransactions counts synced rows no rule filed", async () => {
    const result = await service.importNormalizedTransactions("Checking", [
      { bookedAt: "2026-10-01", description: "VONS #2103", amount: -41.2, externalId: "a" },
      { bookedAt: "2026-10-03", description: "Mystery Shop", amount: -30, externalId: "b" },
    ]);

    expect(result.categorizedByRules).to.equal(1);
    expect(result.uncategorized).to.equal(1);
    expect(result.importedFrom).to.equal("2026-10-01");
    expect(result.importedTo).to.equal("2026-10-03");
  });
});
