const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2480: To sort lists the merchants with no category; Make a rule is offered where a merchant always lands in one category.
describe("CategoryRuleService: To sort and Make a rule (#2480)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let rules;
  let restaurants;
  let groceries;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("to-sort"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    restaurants = await createCategory("Restaurants");
    groceries = await createCategory("Groceries");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function createCategory(name) {
    await services.categoryService.createCategory(name, null, 0);
    return (await services.categoryService.getAllCategories()).find((c) => c.name === name);
  }

  async function insert({ description, category = null, amount = -10, date = "2026-11-12", source = "bank", transferId = null }) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions (date, description, amount, category, original_category, category_source, transfer_id)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [date, description, amount, category, category, source, transferId],
    );
    return rows[0].id;
  }

  describe("To sort", () => {
    it("groups the charges with no category by merchant, with their ids, amounts and days", async () => {
      const ids = [
        await insert({ description: "GYM MEMBERSHIP 09/12", amount: -39, date: "2026-09-12" }),
        await insert({ description: "GYM MEMBERSHIP 10/12", amount: -39, date: "2026-10-12" }),
        await insert({ description: "GYM MEMBERSHIP 11/12", amount: -39, date: "2026-11-12" }),
      ];
      await insert({ description: "CORNER BISTRO", category: "Restaurants" });

      const { groups, total } = await rules.uncategorizedMerchants();

      expect(total).to.equal(3);
      expect(groups).to.have.length(1);
      expect(groups[0]).to.deep.include({
        pattern: "GYM MEMBERSHIP",
        count: 3,
        ids,
        amountLow: 39,
        amountHigh: 39,
        firstDate: "2026-09-12",
        lastDate: "2026-11-12",
      });
    });

    it("never lists a paired transfer", async () => {
      await dbManager.runAsync("PRAGMA foreign_keys = OFF");
      await insert({ description: "CARD PAYMENT", transferId: 7 });
      await insert({ description: "CARD PAYMENT", amount: 10, transferId: 7 });
      await dbManager.runAsync("PRAGMA foreign_keys = ON");

      const { groups } = await rules.uncategorizedMerchants();

      expect(groups.map((g) => g.pattern)).to.not.include("CARD PAYMENT");
    });
  });

  describe("filing a merchant's charges without a rule", () => {
    it("files only the charges asked for that still have no category, and Undo puts them back", async () => {
      const gym = [await insert({ description: "GYM 1" }), await insert({ description: "GYM 2", category: "Uncategorized" })];
      const filedMeanwhile = await insert({ description: "GYM 3", category: "Groceries", source: "user" });

      const filed = await rules.sortMerchant({ categoryId: restaurants.id, ids: [...gym, filedMeanwhile], pattern: null });

      expect(filed.filed).to.equal(2);
      const after = await dbManager.allAsync("SELECT id, category, category_source FROM transactions ORDER BY id");
      expect(after.map((r) => [r.category, r.category_source])).to.deep.equal([
        ["Restaurants", "user"],
        ["Restaurants", "user"],
        ["Groceries", "user"],
      ]);

      await rules.undoSort(restaurants.id, filed.undo);
      const undone = await dbManager.allAsync("SELECT category, category_source FROM transactions ORDER BY id");
      expect(undone.map((r) => [r.category, r.category_source])).to.deep.equal([
        [null, "bank"],
        ["Uncategorized", "bank"],
        ["Groceries", "user"],
      ]);
    });

    it("with Always, makes the rule and files every charge of the merchant, hand-set Uncategorized too; one Undo takes both back", async () => {
      const bank = await insert({ description: "GYM MEMBERSHIP 09/12" });
      const handSet = await insert({ description: "GYM MEMBERSHIP 10/12", category: "Uncategorized", source: "user" });

      const sorted = await rules.sortMerchant({ categoryId: restaurants.id, ids: [bank, handSet], pattern: "GYM MEMBERSHIP" });

      expect(sorted.filed).to.equal(2);
      expect(sorted.undo.ruleId).to.be.a("number");
      expect((await rules.listRules()).map((r) => r.pattern)).to.deep.equal(["GYM MEMBERSHIP"]);
      const after = await dbManager.allAsync("SELECT category FROM transactions ORDER BY id");
      expect(after.map((r) => r.category)).to.deep.equal(["Restaurants", "Restaurants"]);

      await rules.undoSort(restaurants.id, sorted.undo);
      expect(await rules.listRules()).to.deep.equal([]);
      const undone = await dbManager.allAsync("SELECT category, category_source FROM transactions ORDER BY id");
      expect(undone.map((r) => [r.category, r.category_source])).to.deep.equal([
        [null, "bank"],
        ["Uncategorized", "user"],
      ]);
    });

    it("with Always and a rule for the merchant already, files the charges by hand and makes no second rule", async () => {
      const existing = await rules.addRule("GYM MEMBERSHIP", restaurants.id);
      const handSet = await insert({ description: "GYM MEMBERSHIP 10/12", category: "Uncategorized", source: "user" });

      const sorted = await rules.sortMerchant({ categoryId: groceries.id, ids: [handSet], pattern: "gym membership" });

      expect(sorted.filed).to.equal(1);
      expect(sorted.undo.ruleId).to.equal(null);
      expect((await rules.listRules()).map((r) => r.id)).to.deep.equal([existing.id]);
    });

    it("Undo leaves a charge alone once something else has filed it again", async () => {
      const id = await insert({ description: "GYM 1" });
      const sorted = await rules.sortMerchant({ categoryId: restaurants.id, ids: [id], pattern: null });
      await dbManager.runAsync("UPDATE transactions SET category_source = 'rule' WHERE id = ?", [id]);

      const { restored } = await rules.undoSort(restaurants.id, sorted.undo);

      expect(restored).to.equal(0);
      expect((await dbManager.allAsync("SELECT category FROM transactions WHERE id = ?", [id]))[0].category).to.equal("Restaurants");
    });

    it("Undo refuses a rule that files elsewhere, and still puts the hand-filed charges back when the rule is gone", async () => {
      const id = await insert({ description: "GYM MEMBERSHIP 1", category: "Uncategorized", source: "user" });
      const sorted = await rules.sortMerchant({ categoryId: restaurants.id, ids: [id], pattern: "GYM MEMBERSHIP" });
      const other = await rules.addRule("SOMETHING ELSE", groceries.id);
      let error;
      try {
        await rules.undoSort(restaurants.id, { ruleId: other.id, charges: [] });
      } catch (err) {
        error = err;
      }
      expect(error?.statusCode).to.equal(400);

      await dbManager.runAsync("DELETE FROM category_rules WHERE id = ?", [sorted.undo.ruleId]);
      const { restored } = await rules.undoSort(restaurants.id, sorted.undo);
      expect(restored).to.equal(1);
    });

    it("without Always, files the charges and makes no rule", async () => {
      const id = await insert({ description: "GYM MEMBERSHIP 09/12" });

      const sorted = await rules.sortMerchant({ categoryId: restaurants.id, ids: [id], pattern: null });

      expect(sorted).to.deep.include({ filed: 1 });
      expect(sorted.undo.ruleId).to.equal(null);
      expect(await rules.listRules()).to.deep.equal([]);
    });

    it("refuses Uncategorized as the category", async () => {
      const uncategorized = await createCategory("Uncategorized");
      const id = await insert({ description: "GYM 1" });
      let error;
      try {
        await rules.sortMerchant({ categoryId: uncategorized.id, ids: [id], pattern: null });
      } catch (err) {
        error = err;
      }
      expect(error?.statusCode).to.equal(400);
    });
  });

  describe("Make a rule", () => {
    it("is offered for a merchant whose every charge is in one category, with no rule, at the threshold", async () => {
      for (let i = 0; i < 7; i++) await insert({ description: `CORNER BISTRO #${100 + i} 12/0${i + 1}`, category: "Restaurants" });
      await insert({ description: "TWICE SHOP 1", category: "Groceries" });
      await insert({ description: "TWICE SHOP 2", category: "Groceries" });

      const suggestions = await rules.ruleSuggestions();

      expect(suggestions.get(restaurants.id)).to.deep.equal({ pattern: "CORNER BISTRO", charges: 7 });
      expect(suggestions.has(groceries.id)).to.equal(false);
    });

    it("is not offered when one of the merchant's charges is elsewhere or has no category", async () => {
      for (let i = 0; i < 3; i++) await insert({ description: `SPLIT DINER ${i}`, category: "Restaurants" });
      await insert({ description: "SPLIT DINER 9", category: "Groceries" });
      for (let i = 0; i < 3; i++) await insert({ description: `HALF CAFE ${i}`, category: "Restaurants" });
      await insert({ description: "HALF CAFE 9" });

      expect((await rules.ruleSuggestions()).size).to.equal(0);
    });

    it("is not offered when a rule already files the merchant", async () => {
      for (let i = 0; i < 3; i++) await insert({ description: `TACO WINDOW ${i}`, category: "Restaurants" });
      await rules.addRule("TACO WINDOW", restaurants.id);

      expect((await rules.ruleSuggestions()).size).to.equal(0);
    });

    it("is not offered when the rule would also take another merchant's bank charges from their category", async () => {
      for (let i = 0; i < 3; i++) await insert({ description: `AMAZON ${i}`, category: "Restaurants" });
      await insert({ description: "PRIME AMAZON VIDEO", category: "Groceries" });

      expect((await rules.ruleSuggestions()).has(restaurants.id)).to.equal(false);
    });

    it("leaves out paired transfers", async () => {
      await dbManager.runAsync("PRAGMA foreign_keys = OFF");
      for (let i = 0; i < 3; i++) await insert({ description: `CARD PAYMENT ${i}`, category: "Restaurants", transferId: 9 });
      await dbManager.runAsync("PRAGMA foreign_keys = ON");

      expect((await rules.ruleSuggestions()).size).to.equal(0);
    });
  });
});
