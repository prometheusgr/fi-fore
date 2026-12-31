const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2519: the Categories page and the delete check count a category's charges one way.
describe("Categories page and delete check agree on a category's charges (#2519)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-delete-check"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rules");
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) SELECT 'Check Account', 'cash' WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE name = 'Check Account')");
    await dbManager.runAsync(`INSERT INTO categories (id, name, parent_id) VALUES (1, 'Pets', NULL), (2, 'Vet', NULL), (3, 'Toys', NULL)`);
    const account = "(SELECT id FROM accounts WHERE name = 'Check Account')";
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category, pre_rule_category) VALUES
      ('2026-11-02', ${account}, 'A', -10, 'Toys', 'Vet'),
      ('2026-11-03', ${account}, 'B', -10, 'vet ', NULL)
    `);
  });

  const rowFor = async (name) => (await services.categoryService.getAllCategories({ usage: true })).find((c) => c.name === name);

  it("a category a rule moved charges out of is held on the page and the delete check alike", async () => {
    const vetRow = await rowFor("Vet");
    const toys = await rowFor("Toys");
    expect(toys.heldCharges).to.equal(1);
    expect(await services.categoryService.getCategoryUsage("Toys")).to.equal(1);
    expect(vetRow.heldCharges).to.equal(2);
    expect((await rowFor("Pets")).heldCharges).to.equal(0);
    expect((await services.categoryService.deleteCategory(1)).success).to.equal(true);
  });

  it("a case variant counts on both sides", async () => {
    const vet = await rowFor("Vet");
    expect(vet.charges).to.equal(1);
    expect(vet.heldCharges).to.equal(2);
    expect(await services.categoryService.getCategoryUsage("Vet")).to.equal(vet.heldCharges);
    expect((await services.categoryService.deleteCategory(2)).success).to.equal(false);
  });
});
