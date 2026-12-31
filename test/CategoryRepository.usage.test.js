const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2477: a category list asked with usage carries how many charges sit on each category, so pickers can mute unused ones; #2522: one not asked skips the scan.
describe("Category usage on every category list (#2477)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-usage"));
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
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) SELECT 'Usage Checking', 'cash' WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE name = 'Usage Checking')");
    await dbManager.runAsync(`INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL), (2, 'Groceries', 1), (3, 'Bakery', 1)`);
    const account = "(SELECT id FROM accounts WHERE name = 'Usage Checking')";
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-11-02', ${account}, 'A', -10, 'Groceries'),
      ('2026-12-09', ${account}, 'B', -12, 'groceries '),
      ('2026-10-01', ${account}, 'C', -3, 'Food')
    `);
  });

  it("counts charges filed on each category itself, ignoring case and spaces, with the newest date", async () => {
    const categories = await services.categoryService.getAllCategories({ usage: true });
    const by = (name) => categories.find((c) => c.name === name);

    expect(by("Groceries")).to.include({ charges: 2, lastCharge: "2026-12-09" });
    expect(by("Food")).to.include({ charges: 1, lastCharge: "2026-10-01" });
    expect(by("Bakery")).to.include({ charges: 0, lastCharge: null });
  });

  it("carries the counts into the tree the pickers are built from", async () => {
    const tree = await services.categoryService.getCategoryTree({ usage: true });
    const food = tree.find((c) => c.name === "Food");

    expect(food.children.find((c) => c.name === "Bakery").charges).to.equal(0);
    expect(food.children.find((c) => c.name === "Groceries").charges).to.equal(2);
  });

  it("a list asked without usage carries no counts and never scans the charges (#2522)", async () => {
    const queries = [];
    const original = dbManager.allAsync.bind(dbManager);
    dbManager.allAsync = (sql, ...rest) => {
      queries.push(String(sql));
      return original(sql, ...rest);
    };
    try {
      const flat = await services.categoryService.getAllCategories();
      const tree = await services.categoryService.getCategoryTree();
      expect(flat.find((c) => c.name === "Groceries")).to.not.have.any.keys("charges", "heldCharges", "lastCharge", "planItems");
      expect(tree.find((c) => c.name === "Food")).to.not.have.any.keys("charges");
      expect(queries.filter((sql) => /FROM transactions/i.test(sql))).to.have.length(0);
    } finally {
      dbManager.allAsync = original;
    }
  });
});
