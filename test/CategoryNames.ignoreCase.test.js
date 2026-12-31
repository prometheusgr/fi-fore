const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Category names ignore case (#661)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-names-ignore-case"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await dbManager.runAsync("DELETE FROM transactions");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const idOf = async (name) =>
    (await services.categoryService.getAllCategories()).find((c) => c.name === name).id;

  const insertTransaction = (category, amount = -5) =>
    dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?)",
      [amount, category],
    );

  const transactionCategories = async () =>
    (await dbManager.allAsync("SELECT category FROM transactions ORDER BY id")).map((r) => r.category);

  it("refuses a new category that differs only in case", async () => {
    await services.categoryService.createCategory("Groceries");

    const result = await services.categoryService.createCategory("groceries");

    expect(result.success).to.equal(false);
    expect(result.message).to.equal("A category with this name already exists");
  });

  it("refuses renaming a category to another one's name in a different case", async () => {
    await services.categoryService.createCategory("Groceries");
    await services.categoryService.createCategory("Food");

    const result = await services.categoryService.renameCategory(await idOf("Food"), "GROCERIES");

    expect(result.success).to.equal(false);
  });

  it("only touches the renamed category's own rows when names differ in case", async () => {
    await services.categoryService.createCategory("Groceries");
    await insertTransaction("Groceries");
    await insertTransaction("groceries");

    const result = await services.categoryService.renameCategory(await idOf("Groceries"), "groceries");

    expect(result.success).to.equal(true);
    expect(await transactionCategories()).to.deep.equal(["groceries", "groceries"]);
  });

  it("files imported rows under an existing category spelled differently", async () => {
    await services.categoryService.createCategory("Groceries");
    await insertTransaction("groceries");
    await insertTransaction(" GROCERIES ");

    const result = await services.categoryService.syncCategoriesFromTransactions();

    expect(result.addedCount).to.equal(0);
    expect(await transactionCategories()).to.deep.equal(["Groceries", "Groceries"]);
  });

  it("creates one category for new spellings of the same name", async () => {
    await insertTransaction("fuel");
    await insertTransaction("Fuel");

    await services.categoryService.syncCategoriesFromTransactions();

    const fuels = await dbManager.allAsync(
      "SELECT name FROM categories WHERE LOWER(name) = 'fuel'",
    );
    expect(fuels.map((r) => r.name)).to.deep.equal(["Fuel"]);
    expect(await transactionCategories()).to.deep.equal(["Fuel", "Fuel"]);
  });

  it("files a lowercase \"income\" under the Income root it creates", async () => {
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM categories");
    await insertTransaction("income", 3000);

    await services.categoryService.syncCategoriesFromTransactions();

    const incomes = await dbManager.allAsync(
      "SELECT name, parent_id FROM categories WHERE LOWER(name) = 'income'",
    );
    expect(incomes).to.deep.equal([{ name: "Income", parent_id: null }]);
    expect(await transactionCategories()).to.deep.equal(["Income"]);
  });

  it("files any spelling of Income under the Income root, whatever the amounts' sign", async () => {
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM categories");
    await insertTransaction("INCOME", -20);

    const preview = await services.transactionService.previewImport(
      "Date,Account,Description,Amount,Category\n2025-01-01,Checking,Refund,-20.00,income",
    );
    await services.categoryService.syncCategoriesFromTransactions();

    expect(preview.summary.newCategories).to.deep.equal(["Income"]);
    const rows = await dbManager.allAsync("SELECT name, parent_id FROM categories ORDER BY id");
    expect(rows).to.deep.equal([{ name: "Income", parent_id: null }]);
    expect(await transactionCategories()).to.deep.equal(["Income"]);
  });

  it("previews the same new categories the import creates", async () => {
    const csv = [
      "Date,Account,Description,Amount,Category",
      "2025-01-01,Checking,a,-5.00,Café",
      "2025-01-02,Checking,b,-5.00,CAFÉ",
      "2025-01-03,Checking,c,-5.00,fuel",
      "2025-01-04,Checking,d,-5.00,FUEL",
    ].join("\n");
    const before = new Set((await dbManager.allAsync("SELECT name FROM categories")).map((r) => r.name));

    const preview = await services.transactionService.previewImport(csv);
    await services.transactionService.importTransactions(csv);

    const created = (await dbManager.allAsync("SELECT name FROM categories")).map((r) => r.name).filter((n) => !before.has(n));
    expect([...preview.summary.newCategories].sort()).to.deep.equal(created.sort());
  });

  it("names a new category by its most used spelling, in the preview and the import", async () => {
    const csv = [
      "Date,Account,Description,Amount,Category",
      "2025-01-01,Checking,a,-5.00,FUEL",
      "2025-01-02,Checking,b,-6.00,Fuel",
      "2025-01-03,Checking,c,-7.00,Fuel",
    ].join("\n");

    const preview = await services.transactionService.previewImport(csv);
    await services.transactionService.importTransactions(csv);

    expect(preview.summary.newCategories).to.deep.equal(["Fuel"]);
    const fuels = await dbManager.allAsync("SELECT name FROM categories WHERE LOWER(name) = 'fuel'");
    expect(fuels.map((r) => r.name)).to.deep.equal(["Fuel"]);
  });

  it("does not touch transactions when every category is already filed", async () => {
    await insertTransaction("Groceries");
    await services.categoryService.syncCategoriesFromTransactions();
    const run = dbManager.runAsync;
    let writes = 0;
    dbManager.runAsync = function (...args) {
      writes += 1;
      return run.apply(this, args);
    };

    try {
      await services.categoryService.syncCategoriesFromTransactions();
    } finally {
      dbManager.runAsync = run;
    }

    expect(writes).to.equal(0);
  });

  it("does not count another spelling of an existing category as new in the import preview", async () => {
    await services.categoryService.createCategory("Groceries");

    const preview = await services.transactionService.previewImport(
      [
        "Date,Account,Description,Amount,Category",
        "2025-01-01,Checking,Shop,-5.00,groceries",
        "2025-01-02,Checking,Pump,-40.00,fuel",
        "2025-01-03,Checking,Pump,-41.00,Fuel",
      ].join("\n"),
    );

    expect(preview.summary.newCategories).to.deep.equal(["Fuel"]);
  });
});
