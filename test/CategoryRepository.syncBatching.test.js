const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Category sync query count (#298)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-sync-batching"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM categories");
  });

  async function insertCategories(count) {
    for (let i = 0; i < count; i += 1) {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category)
         VALUES ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?)`,
        [i % 3 === 0 ? 100 : -100, `Cat ${i}`],
      );
    }
  }

  async function countQueries(fn) {
    let count = 0;
    const run = dbManager.runAsync;
    const all = dbManager.allAsync;
    dbManager.runAsync = function (...args) {
      count += 1;
      return run.apply(this, args);
    };
    dbManager.allAsync = function (...args) {
      count += 1;
      return all.apply(this, args);
    };
    try {
      return { result: await fn(), count };
    } finally {
      dbManager.runAsync = run;
      dbManager.allAsync = all;
    }
  }

  it("runs the same number of queries for 3 or 30 new categories", async () => {
    await insertCategories(3);
    const small = await countQueries(() =>
      services.categoryService.syncCategoriesFromTransactions(),
    );

    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM categories");
    await insertCategories(30);
    const large = await countQueries(() =>
      services.categoryService.syncCategoriesFromTransactions(),
    );

    expect(small.result.addedCount).to.equal(5);
    expect(large.result.addedCount).to.equal(32);
    expect(large.count).to.equal(small.count);
    expect(large.count).to.be.at.most(40);
  });

  it("keeps placement, ids and the effective-mapping cache correct", async () => {
    for (const [name, amount] of [
      ["Groceries", -50],
      ["Restaurants", -20],
      ["Paychecks/Salary", 3000],
    ]) {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category)
         VALUES ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?)`,
        [amount, name],
      );
    }
    const { newCategories } =
      await services.categoryService.syncCategoriesFromTransactions();

    const rows = await dbManager.allAsync(
      `SELECT c.id, c.name, p.name AS parent FROM categories c
       JOIN categories p ON p.id = c.parent_id`,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName.Groceries.parent).to.equal("Expense");
    expect(byName.Restaurants.parent).to.equal("Expense");
    expect(byName["Paychecks/Salary"].parent).to.equal("Income");
    for (const c of newCategories) {
      expect(c.id).to.equal(Number(byName[c.name].id));
    }
    expect(newCategories.find((c) => c.name === "Groceries").bucket).to.not.equal(null);

    const snapshot = () =>
      dbManager.allAsync(
        `SELECT original_category_id, mapped_rule_category_id
         FROM effective_category_mappings ORDER BY original_category_id`,
      );
    const incremental = await snapshot();
    // Only the new categories were refreshed; the stale rows keyed on deleted ids cannot be
    // rewritten in place, so compare what a whole-cache rebuild says about the new ones.
    const newIds = new Set(newCategories.map((c) => Number(c.id)));
    await services.categoryRepo.mappingCache.refreshCache();
    const forNewCategories = (rows) =>
      rows.filter((row) => newIds.has(Number(row.original_category_id)));
    expect(forNewCategories(incremental)).to.deep.equal(
      forNewCategories(await snapshot()),
    );
  });

  it("places new categories under an existing non-root Income instead of adding a second one (#391)", async () => {
    await dbManager.runAsync(
      "INSERT INTO categories (id, name, parent_id) VALUES (901, 'Money In', NULL), (902, 'Income', 901)",
    );
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', 3000, 'Bonus')`,
    );

    await services.categoryService.syncCategoriesFromTransactions();

    const incomes = await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Income'");
    expect(incomes.map((r) => Number(r.id))).to.deep.equal([902]);
    const [bonus] = await dbManager.allAsync("SELECT parent_id FROM categories WHERE name = 'Bonus'");
    expect(Number(bonus.parent_id)).to.equal(902);
  });

  it("never creates a category named Uncategorized (#2454)", async () => {
    await dbManager.runAsync(
      `INSERT INTO transactions (date, description, amount, category) VALUES ('2026-01-01', 'x', -5, 'Uncategorized')`,
    );
    const result = await services.categoryService.syncCategoriesFromTransactions();
    expect(result.newCategories.map((c) => c.name)).to.not.include("Uncategorized");
    const rows = await dbManager.allAsync("SELECT name FROM categories WHERE LOWER(name) = 'uncategorized'");
    expect(rows).to.deep.equal([]);
  });
});
