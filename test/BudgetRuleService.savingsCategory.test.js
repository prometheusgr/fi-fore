const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("BudgetRuleService.getSavingsCategoryName (#1142)", () => {
  let service;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("savings-category-name"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of ["category_rule_mappings", "rule_categories", "budget_rules", "categories"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const id = await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await service.setActiveBudgetRule(id);
  });

  it("names a category mapped to the Savings bucket", async () => {
    const rule = await service.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync("INSERT INTO categories (id, name) VALUES (1, 'Rent'), (2, 'Brokerage')");
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, ${bucket("Needs")}), (2, ${bucket("Savings")})`,
    );
    expect(await service.getSavingsCategoryName()).to.equal("Brokerage");
  });

  it("is null when no category is mapped to Savings", async () => {
    await dbManager.runAsync("INSERT INTO categories (id, name) VALUES (1, 'Rent')");
    expect(await service.getSavingsCategoryName()).to.equal(null);
  });
});
