const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("TransactionService.previewImport respects category rules (#750)", () => {
  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("preview-rules"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await services.categoryService.createCategory("Groceries", null, 0);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function addRule(pattern) {
    const groceries = (await services.categoryService.getAllCategories()).find(
      (c) => c.name === "Groceries",
    );
    await services.categoryRuleService.addRule(pattern, groceries.id);
  }

  async function categoryNames() {
    return (await dbManager.allAsync("SELECT name FROM categories")).map((r) => r.name);
  }

  const csv = (...rows) =>
    ["Date,Account,Description,Amount,Category", ...rows].join("\n");

  it("does not list a rule hit's bank category, and the import creates none", async () => {
    await addRule("vons");
    const file = csv(
      "2026-10-01,Checking,VONS #2103,-41.20,Merchandise",
      "2026-10-02,Checking,Shell Oil,-30.00,Gas Stations",
    );
    const before = await categoryNames();

    const { summary } = await services.transactionService.previewImport(file);
    await services.transactionService.importTransactions(file);
    const created = (await categoryNames()).filter((n) => !before.includes(n));

    expect(summary.newCategories).to.deep.equal(["Gas Stations"]);
    expect(created).to.deep.equal(summary.newCategories);
  });

  it("keeps the category listed when another row without a rule hit uses it", async () => {
    await addRule("vons");
    const file = csv(
      "2026-10-01,Checking,VONS #2103,-41.20,Merchandise",
      "2026-10-02,Checking,Hardware,-30.00,Merchandise",
    );
    const before = await categoryNames();

    const { summary } = await services.transactionService.previewImport(file);
    await services.transactionService.importTransactions(file);
    const created = (await categoryNames()).filter((n) => !before.includes(n));

    expect(summary.newCategories).to.deep.equal(["Merchandise"]);
    expect(created).to.deep.equal(["Merchandise"]);
  });

  it("lists every bank category when the household has no rules", async () => {
    const { summary } = await services.transactionService.previewImport(
      csv(
        "2026-10-01,Checking,VONS #2103,-41.20,Merchandise",
        "2026-10-02,Checking,Shell Oil,-30.00,Gas Stations",
      ),
    );

    expect(summary.newCategories).to.have.members(["Merchandise", "Gas Stations"]);
  });
});
