const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2477: Categories opens on which categories are in use; the answer card's counts come from the data.
describe("CategoriesPageService (#2477)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let page;

  const addTransaction = (description, category) =>
    dbManager.runAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-12-09', ?, -10, ?)", [
      description,
      category,
    ]);

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("categories-page-service"));
    services = createTestServices(dbManager);
    page = services.categoriesPageService;
    await dbManager.waitUntilReady();

    const categories = services.categoryService;
    const expense = (await categories.getAllCategories()).find((c) => c.name === "Expense");
    await categories.createCategory("Groceries", expense.id);
    await categories.createCategory("Pottery", expense.id);
    const groceries = (await categories.getAllCategories()).find((c) => c.name === "Groceries");
    await services.categoryRuleService.addRule("VONS", groceries.id);
    await addTransaction("VONS #1", "Groceries");
    await addTransaction("VONS #2", "Groceries");
    await addTransaction("CORNER CAFE", null);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("answers how many categories are in use, how many never were, and what rules file", async () => {
    const data = await page.build({});
    const all = await services.categoryService.getAllCategories();

    expect(data.answer.inUse).to.equal(1);
    expect(data.answer.unused).to.equal(all.length - 1);
    expect(data.answer.rules).to.equal(1);
    expect(data.answer.ruleCharges).to.equal(2);
    expect(data.answer.merchants).to.equal(1);
  });

  it("opens on In use: unused categories stay off the list until asked for", async () => {
    const data = await page.build({});
    const names = data.groups.flatMap((g) => g.rows.map((r) => r.name));

    expect(data.show).to.equal("in-use");
    expect(names).to.include("Groceries");
    expect(names).to.not.include("Pottery");
    expect(data.counts["in-use"]).to.equal(1);
  });

  it("lists unused categories under Unused and finds them by search", async () => {
    const data = await page.build({ show: "unused", q: "pott" });
    const names = data.groups.flatMap((g) => g.rows.map((r) => r.name));

    expect(names).to.deep.equal(["Pottery"]);
  });

  it("opens a named category's bucket picker for the Transactions link (#1308)", async () => {
    const pottery = (await services.categoryService.getAllCategories()).find((c) => c.name === "Pottery");
    const data = await page.build({ show: "all", bucketFor: "pottery" });

    expect(data.openBucket).to.equal(pottery.id);
  });

  it("offers the active rule's buckets for the new-category form", async () => {
    const data = await page.build({});
    expect(data.buckets.map((b) => b.name)).to.include("Needs");
  });

  // #2480: To sort lists the merchants with no category; a merchant that always lands in one category offers Make a rule.
  describe("To sort and Make a rule (#2480)", () => {
    before(async () => {
      for (let i = 1; i <= 3; i++) await addTransaction(`CORNER BISTRO #${i}`, "Groceries");
    });

    it("counts To sort's merchants on its chip and lists them, each with its charges", async () => {
      const data = await page.build({ show: "to-sort" });

      expect(data.show).to.equal("to-sort");
      expect(data.counts["to-sort"]).to.equal(1);
      expect(data.toSort.groups.map((g) => [g.pattern, g.count])).to.deep.equal([["CORNER CAFE", 1]]);
      expect(data.groups).to.deep.equal([]);
    });

    it("keeps To sort on top of In use, and leaves it off the other chips", async () => {
      expect((await page.build({})).toSort.groups).to.have.length(1);
      expect((await page.build({ show: "unused" })).toSort.groups).to.deep.equal([]);
    });

    it("files into any category but Uncategorized", async () => {
      const names = (await page.build({})).fileTargets.flatMap(function flat(c) {
        return [c.name, ...(c.children ?? []).flatMap(flat)];
      });
      expect(names).to.include("Groceries");
      expect(names).to.not.include("Uncategorized");
    });

    it("names the merchant a Make a rule would file, on its category's row", async () => {
      const data = await page.build({});
      const groceries = data.groups.flatMap((g) => g.rows).find((r) => r.name === "Groceries");

      expect(groceries.ruleSuggestion).to.deep.equal({ pattern: "CORNER BISTRO", charges: 3 });
    });

    it("scopes To sort to the days a link names", async () => {
      expect((await page.build({ show: "to-sort", from: "2027-01-01", to: "2027-01-31" })).toSort.groups).to.deep.equal([]);
      const scoped = await page.build({ show: "to-sort", from: "2026-12-01", to: "2026-12-31" });
      expect(scoped.toSort.scope).to.deep.equal({ from: "2026-12-01", to: "2026-12-31" });
      expect(scoped.toSort.groups).to.have.length(1);
    });
  });
});
