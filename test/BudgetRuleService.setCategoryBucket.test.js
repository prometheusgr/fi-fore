const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2477: Categories is the one place a category's bucket is set (#340); the write hands back what Undo restores.
describe("BudgetRuleService.setCategoryBucket (#2477)", function () {
  this.timeout(15000);

  let dbManager;
  let service;
  let needs;
  let wants;
  let categoryId;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("set-category-bucket"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync("DELETE FROM categories WHERE name NOT IN ('Income', 'Expense')");
    const ruleId = await service.createBudgetRule("Test rule", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 50 },
    ]);
    await service.setActiveBudgetRule(ruleId);
    const rows = await dbManager.allAsync("SELECT id, name FROM rule_categories WHERE budget_rule_id = ?", [ruleId]);
    needs = rows.find((row) => row.name === "Needs").id;
    wants = rows.find((row) => row.name === "Wants").id;
    await dbManager.runAsync("INSERT INTO categories (name, sort_order) VALUES ('Pottery', 10)");
    categoryId = Number((await dbManager.getAsync("SELECT id FROM categories WHERE name = 'Pottery'")).id);
  });

  const mapping = () =>
    dbManager.getAsync("SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ?", [categoryId]);

  it("sets a chosen bucket as the user's own, and names the charges it moves", async () => {
    await dbManager.runAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-12-01', 'Clay', -20, 'Pottery')");
    const change = await service.setCategoryBucket(categoryId, needs);
    const row = await mapping();
    expect(Number(row.rule_category_id)).to.equal(needs);
    expect(Number(row.assumed)).to.equal(0);
    expect(change).to.include({ category: "Pottery", bucket: "Needs", charges: 1 });
    expect(change.previous).to.equal(null);
  });

  it("hands back an assumed bucket as the previous mapping, so Undo can put it back assumed", async () => {
    await dbManager.runAsync("INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, 1)", [categoryId, wants]);
    const change = await service.setCategoryBucket(categoryId, needs);
    expect(change.previous).to.deep.equal({ ruleCategoryId: wants, assumed: true });

    await service.setCategoryBucket(categoryId, wants, true);
    const row = await mapping();
    expect(Number(row.rule_category_id)).to.equal(wants);
    expect(Number(row.assumed)).to.equal(1);
  });

  it("removes the category's own mapping for null", async () => {
    await service.setCategoryBucket(categoryId, needs);
    const change = await service.setCategoryBucket(categoryId, null);
    expect(await mapping()).to.not.be.ok;
    expect(change.bucket).to.equal(null);
  });

  it("refuses a bucket outside the active rule", async () => {
    let error;
    try {
      await service.setCategoryBucket(categoryId, 999999);
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(400);
    expect(await mapping()).to.not.be.ok;
  });

  it("refuses an income category, which the ratio doesn't count", async () => {
    const income = Number((await dbManager.getAsync("SELECT id FROM categories WHERE name = 'Income'")).id);
    let error;
    try {
      await service.setCategoryBucket(income, needs);
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(400);
    expect(error.message).to.match(/income/i);
  });

  it("answers a missing category with 404", async () => {
    let error;
    try {
      await service.setCategoryBucket(999999, needs);
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(404);
  });
});
