const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("+ New Category on a row gives the category a bucket (#2424)", () => {
  let dbManager;
  let categories;
  let bucket;

  const mappingOf = async (name) =>
    dbManager.getAsync(
      `SELECT crm.rule_category_id, crm.assumed FROM category_rule_mappings crm
       JOIN categories c ON c.id = crm.category_id WHERE c.name = ?`,
      [name],
    );

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-create-from-row"));
    const services = createTestServices(dbManager);
    categories = services.categoryService;
    await dbManager.waitUntilReady();
    const budget = services.budgetRuleService;
    const id = await budget.createBudgetRule("50/30/20 row", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await budget.setActiveBudgetRule(id);
    const rule = await budget.getActiveBudgetRule();
    bucket = (name) => rule.categories.find((c) => c.name === name).id;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("maps a top-level category left alone to fi-fore's default, assumed", async () => {
    const result = await categories.createCategoryFromRow("Pottery 2424", null, null);

    expect(result.success).to.equal(true);
    expect(await mappingOf("Pottery 2424")).to.deep.equal({ rule_category_id: bucket("Wants"), assumed: 1 });
  });

  it("maps a chosen bucket as the user's choice", async () => {
    await categories.createCategoryFromRow("Tuition 2424", null, bucket("Needs"));

    expect(await mappingOf("Tuition 2424")).to.deep.equal({ rule_category_id: bucket("Needs"), assumed: 0 });
  });

  it("leaves a child left alone to its parent's bucket", async () => {
    const parent = await categories.createCategoryFromRow("Studio 2424", null, bucket("Savings"));
    await categories.createCategoryFromRow("Clay 2424", parent.categoryId, null);

    expect(await mappingOf("Clay 2424")).to.not.exist;
  });

  it("maps a child's chosen bucket as the user's choice", async () => {
    const parent = await categories.createCategoryFromRow("Garage 2424", null, bucket("Needs"));
    await categories.createCategoryFromRow("Tools 2424", parent.categoryId, bucket("Wants"));

    expect(await mappingOf("Tools 2424")).to.deep.equal({ rule_category_id: bucket("Wants"), assumed: 0 });
  });

  it("refuses a bucket outside the active rule and creates nothing", async () => {
    const result = await categories.createCategoryFromRow("Nowhere 2424", null, 999999);

    expect(result.success).to.equal(false);
    expect(await dbManager.getAsync("SELECT id FROM categories WHERE name = 'Nowhere 2424'")).to.not.exist;
  });
});
