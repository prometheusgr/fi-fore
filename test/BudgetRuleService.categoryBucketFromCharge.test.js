const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("A row's bucket edit sets its category's bucket (#2424)", () => {
  let dbManager;
  let service;
  let bucket;

  const mapping = async (categoryId) =>
    dbManager.getAsync("SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ?", [categoryId]);
  const override = async (id) =>
    (await dbManager.getAsync("SELECT rule_category_override_id AS id FROM transactions WHERE id = ?", [id])).id;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-bucket-from-charge"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of ["transactions", "accounts", "category_rule_mappings", "rule_categories", "budget_rules", "categories"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const id = await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await service.setActiveBudgetRule(id);
    const rule = await service.getActiveBudgetRule();
    bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync("INSERT INTO categories (id, name) VALUES (1, 'Groceries'), (2, 'Fun'), (5, 'Income')");
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (6, 'Salary', 5)");
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (1, ${bucket("Needs")}, 1)`,
    );
    await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type, default_rule_category_id) VALUES
      (1, 'Checking', 'cash', NULL), (2, 'Saver', 'cash', ${bucket("Savings")})`);
    await dbManager.runAsync(`INSERT INTO transactions (id, date, account_id, description, amount, category, rule_category_override_id) VALUES
      (10, '2026-12-01', 1, 'SHOP A', -5, 'Groceries', ${bucket("Savings")}),
      (11, '2026-12-02', 1, 'SHOP B', -5, 'Groceries', NULL),
      (12, '2026-11-02', 1, 'SHOP C', -5, 'Groceries', NULL),
      (13, '2026-12-03', 2, 'SHOP D', -5, 'Groceries', NULL),
      (14, '2026-12-04', 1, 'GAME', -5, 'Fun', NULL),
      (15, '2026-12-05', 1, 'PAY', 900, 'Salary', NULL),
      (16, '2026-12-06', 1, 'MYSTERY', -5, NULL, NULL)`);
  });

  it("maps the category as the user's choice, clears the charge's override, and counts the charges that follow", async () => {
    const change = await service.setCategoryBucketFromCharge(10, bucket("Wants"));

    expect(await mapping(1)).to.deep.equal({ rule_category_id: bucket("Wants"), assumed: 0 });
    expect(await override(10)).to.equal(null);
    expect(change.category).to.equal("Groceries");
    expect(change.bucket).to.equal("Wants");
    expect(change.charges).to.equal(3);
  });

  it("never leaves a user-set bucket assumed, even when it picks the bucket fi-fore guessed", async () => {
    await service.setCategoryBucketFromCharge(11, bucket("Needs"));

    expect(await mapping(1)).to.deep.equal({ rule_category_id: bucket("Needs"), assumed: 0 });
  });

  it("maps a category that had no bucket", async () => {
    await service.setCategoryBucketFromCharge(14, bucket("Wants"));

    expect(await mapping(2)).to.deep.equal({ rule_category_id: bucket("Wants"), assumed: 0 });
  });

  it("undo restores the previous mapping, assumed included, and the charge's override", async () => {
    const change = await service.setCategoryBucketFromCharge(10, bucket("Wants"));
    await service.undoCategoryBucketChange(change.undo);

    expect(await mapping(1)).to.deep.equal({ rule_category_id: bucket("Needs"), assumed: 1 });
    expect(await override(10)).to.equal(bucket("Savings"));
  });

  it("undo removes a mapping the category didn't have", async () => {
    const change = await service.setCategoryBucketFromCharge(14, bucket("Wants"));
    await service.undoCategoryBucketChange(change.undo);

    expect(await mapping(2)).to.not.exist;
  });

  it("refuses an uncategorized or income charge, and a bucket outside the active rule", async () => {
    for (const id of [15, 16]) {
      let error;
      await service.setCategoryBucketFromCharge(id, bucket("Wants")).catch((e) => (error = e));
      expect(error?.statusCode, String(id)).to.equal(400);
    }
    let error;
    await service.setCategoryBucketFromCharge(11, 999999).catch((e) => (error = e));
    expect(error?.statusCode).to.equal(400);
    expect(await mapping(1)).to.deep.equal({ rule_category_id: bucket("Needs"), assumed: 1 });
  });

  it("refuses an undo whose category isn't the charge's", async () => {
    const change = await service.setCategoryBucketFromCharge(10, bucket("Wants"));
    let error;
    await service.undoCategoryBucketChange({ ...change.undo, categoryId: 2 }).catch((e) => (error = e));

    expect(error?.statusCode).to.equal(400);
    expect(await mapping(2)).to.not.exist;
  });

  it("refuses a charge that doesn't exist", async () => {
    let error;
    await service.setCategoryBucketFromCharge(999, bucket("Wants")).catch((e) => (error = e));
    expect(error?.statusCode).to.equal(404);
  });
});
