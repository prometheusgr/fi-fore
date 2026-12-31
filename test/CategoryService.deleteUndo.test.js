const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2477: Delete takes an unused category only, and hands back what its Undo puts back.
describe("CategoryService delete with Undo (#2477)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let categories;
  let expense;
  let needs;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-delete-undo"));
    services = createTestServices(dbManager);
    categories = services.categoryService;
    await dbManager.waitUntilReady();
    expense = (await categories.getAllCategories()).find((c) => c.name === "Expense");
    needs = (await services.budgetRuleService.getBucketOptions()).find((b) => b.name === "Needs");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const idOf = async (name) => (await categories.getAllCategories()).find((c) => c.name === name)?.id;
  const ownMapping = (id) => dbManager.getAsync("SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ?", [id]);

  it("deletes an unused category with its own bucket, and Undo puts both back", async () => {
    await categories.createCategory("Pottery", expense.id, 7);
    const id = await idOf("Pottery");
    await services.budgetRuleService.setCategoryBucket(id, needs.id);

    const result = await categories.deleteCategory(id);

    expect(result.success).to.equal(true);
    expect(result.deleted).to.deep.equal({
      name: "Pottery",
      parentId: expense.id,
      sortOrder: 7,
      mapping: { ruleCategoryId: needs.id, assumed: false },
    });
    expect(await idOf("Pottery")).to.equal(undefined);
    expect(await ownMapping(id)).to.not.be.ok;

    const restored = await categories.restoreCategory(result.deleted);
    const back = await categories.getAllCategories();
    const pottery = back.find((c) => c.name === "Pottery");
    expect(pottery.parent_id).to.equal(expense.id);
    expect(restored.id).to.equal(pottery.id);
    expect(Number((await ownMapping(pottery.id)).rule_category_id)).to.equal(needs.id);
  });

  it("refuses a category with categories under it, rather than lifting them to the top", async () => {
    await categories.createCategory("Hobbies", expense.id);
    await categories.createCategory("Knitting", await idOf("Hobbies"));

    const result = await categories.deleteCategory(await idOf("Hobbies"));

    expect(result.success).to.equal(false);
    expect(result.message).to.include("1 category under it");
  });

  // #2521: plan items name their category; deleting under them would orphan them.
  it("refuses a category plan items use, naming how many, and leaves it in place", async () => {
    await categories.createCategory("Dues", expense.id);
    for (const amount of [10, 20]) {
      await dbManager.runAsync("INSERT INTO forecasts (category, amount, frequency) VALUES (?, ?, 'monthly')", [" dues ", amount]);
    }

    const result = await categories.deleteCategory(await idOf("Dues"));

    expect(result.success).to.equal(false);
    expect(result.message).to.include("2 plan items use it");
    expect(await idOf("Dues")).to.be.a("number");
    const listed = (await categories.getAllCategories({ usage: true })).find((c) => c.name === "Dues");
    expect(listed.planItems).to.equal(2);
  });

  it("has no credit-payment flag left to carry in Undo (table dropped by migration 024)", async () => {
    const table = await dbManager.getAsync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'credit_payment_categories'");
    expect(table).to.not.be.ok;
  });

  it("refuses to restore over a name taken since", async () => {
    let error;
    try {
      await categories.restoreCategory({ name: "Knitting", parentId: null, sortOrder: 0, mapping: null });
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(409);
  });

  it("refuses to restore a bucket outside the active rule", async () => {
    let error;
    try {
      await categories.restoreCategory({ name: "Weaving", parentId: null, sortOrder: 0, mapping: { ruleCategoryId: 999999, assumed: false } });
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(400);
    expect(await idOf("Weaving")).to.equal(undefined);
  });
});
