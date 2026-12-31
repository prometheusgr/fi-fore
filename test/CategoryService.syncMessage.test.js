const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("CategoryService sync message names the picked buckets (#339)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-sync-message"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await dbManager.runAsync("DELETE FROM transactions");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const insertTransaction = (category) =>
    dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', -5, ?)",
      [category],
    );

  it("says fi-fore picked a bucket for several new categories", async () => {
    await insertTransaction("Pottery");
    await insertTransaction("Archery");
    await insertTransaction("Falconry");

    const result = await services.categoryService.syncCategoriesFromTransactions();

    expect(result.addedCount).to.equal(3);
    expect(result.message).to.equal(
      "Synced 3 new categories. fi-fore picked a bucket for each (shown as Assumed). Confirm or change them below.",
    );
  });

  it("keeps the singular for one new category", async () => {
    await insertTransaction("Pottery");

    const result = await services.categoryService.syncCategoriesFromTransactions();

    expect(result.message).to.equal(
      "Synced 1 new category. fi-fore picked a bucket for it (shown as Assumed). Confirm or change it below.",
    );
  });

  it("leaves the message alone when nothing is new", async () => {
    const result = await services.categoryService.syncCategoriesFromTransactions();

    expect(result.addedCount).to.equal(0);
    expect(result.message).to.equal("Synced 0 new categories from transactions");
  });
});
