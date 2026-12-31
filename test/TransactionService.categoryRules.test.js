const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("TransactionService applies category rules on import (#537)", () => {
  let dbManager;
  let services;
  let service;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("import-category-rules"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    service = services.transactionService;
    await services.categoryService.createCategory("Groceries", null, 0);
    const groceries = (await services.categoryService.getAllCategories()).find(
      (c) => c.name === "Groceries",
    );
    await services.categoryRuleService.addRule("vons #2103", groceries.id);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function stored() {
    return dbManager.allAsync(
      `SELECT description, category, original_category, category_source, pre_rule_category
       FROM transactions ORDER BY description`,
    );
  }

  const CSV = [
    "Date,Account,Description,Amount,Category",
    "2026-10-01,Checking,VONS #2103,-41.20,Merchandise",
    "2026-10-02,Checking,Shell Oil,-30.00,Gas Stations",
  ].join("\n");

  const ruleHit = {
    description: "VONS #2103",
    category: "Groceries",
    original_category: "Merchandise",
    category_source: "rule",
    pre_rule_category: "Merchandise",
  };
  const bankRow = {
    description: "Shell Oil",
    category: "Gas Stations",
    original_category: "Gas Stations",
    category_source: "bank",
    pre_rule_category: null,
  };

  it("importTransactions files a rule's description under its category and counts it", async () => {
    const result = await service.importTransactions(CSV);

    expect(result.success).to.equal(true);
    expect(result.categorizedByRules).to.equal(1);
    expect(result.message).to.include("1 categorized by your rules.");
    expect(await stored()).to.deep.equal([bankRow, ruleHit]);
  });

  it("importTransactions still creates the bank's new categories for rows no rule matched", async () => {
    const result = await service.importTransactions(CSV);

    expect(result.newCategories.map((c) => c.name)).to.deep.equal(["Gas Stations"]);
  });

  it("importTransactionsSkipDuplicates applies the same rules", async () => {
    const result = await service.importTransactionsSkipDuplicates(CSV);

    expect(result.categorizedByRules).to.equal(1);
    expect(result.message).to.include("1 categorized by your rules.");
    expect(await stored()).to.deep.equal([bankRow, ruleHit]);
  });

  it("importNormalizedTransactions applies the same rules to a live source's rows", async () => {
    const result = await service.importNormalizedTransactions("Checking", [
      { externalId: "S1", bookedAt: "2026-10-01", amount: -41.2, description: "VONS #2103" },
      { externalId: "S2", bookedAt: "2026-10-02", amount: -30, description: "Shell Oil" },
    ]);

    expect(result.categorizedByRules).to.equal(1);
    expect(result.message).to.include("1 categorized by your rules.");
    expect(await stored()).to.deep.equal([
      { ...bankRow, category: "Uncategorized", original_category: "Uncategorized" },
      { ...ruleHit, description: "VONS #2103", original_category: "Uncategorized", pre_rule_category: "Uncategorized" },
    ]);
  });

  it("leaves a row the bank already filed under the rule's category as the bank's", async () => {
    const result = await service.importTransactions(
      "Date,Account,Description,Amount,Category\n2026-10-01,Checking,VONS #2103,-41.20,Groceries",
    );

    expect(result.categorizedByRules).to.equal(0);
    expect(result.message).to.not.include("categorized by your rules");
    expect((await stored())[0].category_source).to.equal("bank");
  });

  it("imports a file larger than one SQLite statement can bind", async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => `2026-10-01,Checking,Row ${i},-1.00,Misc`);

    const result = await service.importTransactions(["Date,Account,Description,Amount,Category", ...rows].join("\n"));

    expect(result.count).to.equal(4000);
  });

  it("counts only imported rows, not duplicates skipped", async () => {
    await service.importTransactions(CSV);
    const again = await service.importTransactionsSkipDuplicates(
      CSV + "\n2026-10-03,Checking,VONS #2103,-12.00,Merchandise",
    );

    expect(again.categorizedByRules).to.equal(1);
  });

  describe("a contains rule takes the description's variants (#766)", () => {
    const VARIANT = [
      "Date,Account,Description,Amount,Category",
      "2026-10-01,Checking,VONS #2103 05/12,-41.20,Merchandise",
    ].join("\n");

    beforeEach(async () => {
      const groceries = (await services.categoryService.getAllCategories()).find((c) => c.name === "Groceries");
      await services.categoryRuleService.addRule("VONS", groceries.id);
    });

    const expected = {
      description: "VONS #2103 05/12",
      category: "Groceries",
      original_category: "Merchandise",
      category_source: "rule",
      pre_rule_category: "Merchandise",
    };

    it("importTransactions (CSV, folder, bank browser, first run)", async () => {
      await service.importTransactions(VARIANT);

      expect(await stored()).to.deep.equal([expected]);
    });

    it("importTransactionsSkipDuplicates", async () => {
      await service.importTransactionsSkipDuplicates(VARIANT);

      expect(await stored()).to.deep.equal([expected]);
    });

    it("importNormalizedTransactions (SimpleFIN)", async () => {
      await service.importNormalizedTransactions("Checking", [
        { externalId: "S1", bookedAt: "2026-10-01", amount: -41.2, description: "VONS #2103 05/12" },
      ]);

      expect(await stored()).to.deep.equal([
        { ...expected, original_category: "Uncategorized", pre_rule_category: "Uncategorized" },
      ]);
    });
  });
});
