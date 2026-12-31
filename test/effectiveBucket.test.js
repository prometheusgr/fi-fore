const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

// #875: one definition of a category's bucket, shared by the ratio, the Categories list and the rule offer.
describe("Effective bucket helper (#875)", () => {
  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("effective-bucket"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function listed() {
    const all = await services.categoryService.getAllCategoriesWithBuckets();
    return new Map(all.map((c) => [c.name, c]));
  }

  async function add(name, parentName) {
    const parent = (await listed()).get(parentName);
    await services.categoryService.createCategory(name, parent.id, 0);
  }

  async function unmap(name) {
    const cat = (await listed()).get(name);
    await dbManager.runAsync("DELETE FROM category_rule_mappings WHERE category_id = ?", [cat.id]);
  }

  async function effective(name) {
    return (await listed()).get(name).effectiveBucket;
  }

  it("a category's own mapping is its bucket, not inherited", async () => {
    expect(await effective("Groceries")).to.deep.equal({
      kind: "bucket", name: "Needs", assumed: true, inheritedFrom: null,
    });
  });

  it("inherits the parent's bucket and names the parent, assumed like the starter mapping it comes from", async () => {
    await add("Streaming Extras", "Entertainment");

    expect(await effective("Streaming Extras")).to.deep.equal({
      kind: "bucket", name: "Wants", assumed: true, inheritedFrom: "Entertainment",
    });
  });

  it("inherits from the nearest mapped ancestor, a grandparent included", async () => {
    await add("Streaming Extras", "Entertainment");
    await add("Concert Tickets", "Streaming Extras");

    expect(await effective("Concert Tickets")).to.deep.equal({
      kind: "bucket", name: "Wants", assumed: true, inheritedFrom: "Entertainment",
    });
  });

  it("drops the marker once the ancestor it comes from is confirmed (#910)", async () => {
    await add("Streaming Extras", "Entertainment");
    const entertainment = (await listed()).get("Entertainment");
    await dbManager.runAsync("UPDATE category_rule_mappings SET assumed = 0 WHERE category_id = ?", [entertainment.id]);

    expect(await effective("Streaming Extras")).to.deep.equal({
      kind: "bucket", name: "Wants", assumed: false, inheritedFrom: "Entertainment",
    });
  });

  it("a mapped child beats its mapped parent", async () => {
    expect((await effective("Hobbies")).inheritedFrom).to.equal(null);
    expect((await effective("Home Improvement")).name).to.equal("Wants");
  });

  it("a parent whose children differ is mixed", async () => {
    expect(await effective("Food")).to.deep.equal({ kind: "mixed" });
    expect(await effective("Home")).to.deep.equal({ kind: "mixed" });
  });

  it("counts toward the assumed Wants fallback with no mapping on the path", async () => {
    await services.categoryService.createCategory("Pet Care", null, 0);
    await unmap("Pet Care");

    expect(await effective("Pet Care")).to.deep.equal({
      kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null,
    });
  });

  it("marks an income category as income, not Wants", async () => {
    expect(await effective("Paycheck")).to.deep.equal({ kind: "income" });
  });

  it("the offer reads the picked leaf's bucket, the list reads Mixed for its parent", async () => {
    const groceries = (await listed()).get("Groceries");
    const offerBucket = await services.categoryRuleService.bucketOf(groceries.id);

    expect(offerBucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: true });
    expect((await effective("Food")).kind).to.equal("mixed");
  });

  describe("agrees with the ratio", () => {
    async function ratioBucketOf(categoryName) {
      await dbManager.runAsync("DELETE FROM transactions");
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category, original_category, category_source)
         VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', -100, ?, ?, 'bank')`,
        [categoryName, categoryName],
      );
      const breakdown = await services.budgetRuleService.getMonthlyRuleBreakdown("2026-03");
      const hit = breakdown.rule_categories.find((b) => b.actual_amount > 0);
      if (hit) return hit.rule_category_name;
      return breakdown.uncategorized_amount > 0 ? "Wants" : null;
    }

    it("on own, inherited, grandparent, fallback and mixed-parent rows", async () => {
      await add("Streaming Extras", "Entertainment");
      await add("Concert Tickets", "Streaming Extras");
      await services.categoryService.createCategory("Pet Care", null, 0);
      await unmap("Pet Care");

      for (const name of ["Groceries", "Restaurants", "Streaming Extras", "Concert Tickets", "Pet Care", "Food"]) {
        const e = await effective(name);
        const helperBucket = e.kind === "mixed" ? "Wants" : e.name;
        expect(await ratioBucketOf(name), name).to.equal(helperBucket);
      }
    });
  });
});
