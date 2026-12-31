const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Writers store a category's own spelling (#675)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-spelling-writers"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await dbManager.runAsync("DELETE FROM transactions");
    await services.categoryService.createCategory("Groceries");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const tx = (category) => ({
    date: "2026-01-01",
    account: "Checking",
    description: "x",
    amount: -5,
    category,
    original_category: category,
  });

  it("insertTransactions rewrites a case-variant category, keeping the bank's original", async () => {
    await services.transactionRepo.insertTransactions([tx(" groceries ")]);

    const [row] = await dbManager.allAsync("SELECT category, original_category FROM transactions");
    expect(row.category).to.equal("Groceries");
    expect(row.original_category).to.equal(" groceries ");
  });

  it("insertTransactions keeps a category with no match as given", async () => {
    await services.transactionRepo.insertTransactions([tx("Brand New")]);

    const [row] = await dbManager.allAsync("SELECT category FROM transactions");
    expect(row.category).to.equal("Brand New");
  });

  it("updateTransactionCategory stores the category's own spelling", async () => {
    await services.transactionRepo.insertTransactions([tx("Other")]);
    const [{ id }] = await dbManager.allAsync("SELECT id FROM transactions");

    await services.transactionRepo.updateTransactionCategory(id, "GROCERIES");

    const [row] = await dbManager.allAsync("SELECT category FROM transactions WHERE id = ?", [id]);
    expect(row.category).to.equal("Groceries");
  });

  it("forecast create, update and updateCategory store the category's own spelling", async () => {
    const repo = services.forecastRepo;
    const created = await repo.create("groceries", 10, "monthly");
    expect(created.category).to.equal("Groceries");

    const updated = await repo.update(created.id, "GROCERIES ", 10, "monthly");
    expect(updated.category).to.equal("Groceries");

    const other = await repo.create("Brand New", 10, "monthly");
    const moved = await repo.updateCategory(other.id, "gRoCeRiEs");
    expect(moved.category).to.equal("Groceries");
  });
});
