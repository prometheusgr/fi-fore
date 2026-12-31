const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("TransactionService files uncategorized imports under the account's default category (#2686)", () => {
  let dbManager;
  let services;
  let service;
  let retirementId;
  let accountId;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-account-default-category"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    service = services.transactionService;
    for (const name of ["Retirement Contributions", "Fees"]) await services.categoryService.createCategory(name, null, 0);
    const categories = await services.categoryService.getAllCategories();
    retirementId = categories.find((c) => c.name === "Retirement Contributions").id;
    await services.categoryRuleService.addRule("plan fee", categories.find((c) => c.name === "Fees").id);
    accountId = (await services.accountService.createAccount("401k", "investment")).accountId;
    await services.accountService.createAccount("Checking", "cash");
    await services.accountService.setImportSettings(accountId, { defaultCategoryId: retirementId });
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const stored = () =>
    dbManager.allAsync(
      `SELECT a.name AS account, t.description, t.category, t.original_category, t.category_source
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id ORDER BY t.description, a.name`,
    );

  const CSV = [
    "Date,Account,Description,Amount,Category",
    "2026-10-01,401k,Employee deferral,500.00,",
    "2026-10-02,401k,Plan fee,-5.00,",
    "2026-10-03,401k,Dividend,12.00,Dividends",
    "2026-10-04,Checking,Corner store,-9.00,",
  ].join("\n");

  const expected = [
    { account: "Checking", description: "Corner store", category: "Uncategorized", original_category: "Uncategorized", category_source: "bank" },
    { account: "401k", description: "Dividend", category: "Dividends", original_category: "Dividends", category_source: "bank" },
    { account: "401k", description: "Employee deferral", category: "Retirement Contributions", original_category: "Uncategorized", category_source: "bank" },
    { account: "401k", description: "Plan fee", category: "Fees", original_category: "Uncategorized", category_source: "rule" },
  ];

  const blankAsUncategorized = (rows) =>
    rows.map((r) => ({ ...r, category: r.category || "Uncategorized", original_category: r.original_category || "Uncategorized" }));

  it("importTransactions gives a row no rule or bank category filed the default, and says so", async () => {
    const result = await service.importTransactions(CSV);

    expect(result.success).to.equal(true);
    expect(result.message).to.include("1 filed under its account's default category.");
    expect(result.filedByAccountDefault).to.equal(1);
    expect(blankAsUncategorized(await stored())).to.deep.equal(expected);
  });

  it("importTransactionsSkipDuplicates does the same", async () => {
    expect((await service.importTransactionsSkipDuplicates(CSV)).filedByAccountDefault).to.equal(1);
    expect(blankAsUncategorized(await stored())).to.deep.equal(expected);
  });

  it("importNormalizedTransactions (live sync) does the same", async () => {
    const result = await service.importNormalizedTransactions("401k", [
      { externalId: "S1", bookedAt: "2026-10-01", amount: 500, description: "Employee deferral" },
      { externalId: "S2", bookedAt: "2026-10-02", amount: -5, description: "Plan fee" },
      { externalId: "S3", bookedAt: "2026-10-03", amount: 12, description: "Dividend", category: "Dividends" },
    ]);
    expect(await stored()).to.deep.equal(expected.filter((r) => r.account === "401k"));
    expect(result.filedByAccountDefault).to.equal(1);
  });

  it("leaves rows imported before the default was set as they are", async () => {
    await services.accountService.setImportSettings(accountId, { defaultCategoryId: null });
    await service.importTransactions(CSV);
    await services.accountService.setImportSettings(accountId, { defaultCategoryId: retirementId });

    const deferral = (await stored()).find((r) => r.description === "Employee deferral");
    expect(deferral.category || "Uncategorized").to.equal("Uncategorized");
  });

  it("never counts Uncategorized as a default that filed anything", async () => {
    const find = async () => (await services.categoryService.getAllCategories()).find((c) => c.name === "Uncategorized");
    if (!(await find())) await services.categoryService.createCategory("Uncategorized", null, 0);
    const uncategorized = await find();
    await dbManager.runAsync("UPDATE accounts SET default_category_id = ? WHERE id = ?", [uncategorized.id, accountId]);
    const result = await service.importTransactions(CSV);
    expect(result.filedByAccountDefault).to.equal(0);
    expect(result.message).to.not.include("default category");
  });

  it("files nothing once the default category is deleted", async () => {
    await dbManager.runAsync("DELETE FROM categories WHERE id = ?", [retirementId]);
    await service.importTransactions(CSV);
    const deferral = (await stored()).find((r) => r.description === "Employee deferral");
    expect(deferral.category || "Uncategorized").to.equal("Uncategorized");
  });
});
