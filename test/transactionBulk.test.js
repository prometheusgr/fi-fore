const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #2774: bulk set category and bucket on many transactions at once. */
describe("Bulk set category and bucket (#2774)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let txnService;
  let budgetRuleService;

  const addTransaction = async (description, category = "Home") => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category, category_source) VALUES ('2026-03-05', ?, -50, ?, 'bank') RETURNING id",
      [description, category],
    );
    return row.id;
  };

  const getCategory = async (id) => {
    const [row] = await dbManager.allAsync("SELECT category, category_source FROM transactions WHERE id = ?", [id]);
    return row;
  };

  const getBucketOverride = async (id) => {
    const [row] = await dbManager.allAsync("SELECT rule_category_override_id FROM transactions WHERE id = ?", [id]);
    return row.rule_category_override_id;
  };

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("txn-bulk"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    txnService = container.get("transactionService");
    budgetRuleService = container.get("budgetRuleService");
  });

  afterEach(async () => {
    await dbManager.close();
  });

  describe("bulk category", () => {
    it("sets category on all given transactions", async () => {
      const ids = [await addTransaction("Lumber"), await addTransaction("Paint")];
      const result = await txnService.bulkSetCategory(ids, "Groceries");
      expect(result.changed).to.equal(2);
      for (const id of ids) {
        const row = await getCategory(id);
        expect(row.category).to.equal("Groceries");
        expect(row.category_source).to.equal("user");
      }
    });

    it("uses canonical category spelling from the categories table", async () => {
      const id = await addTransaction("Lumber", "Home");
      await txnService.bulkSetCategory([id], "  home  ");
      const row = await getCategory(id);
      expect(row.category).to.equal("Home");
    });

    it("counts only rows whose category actually changed", async () => {
      const a = await addTransaction("Lumber", "Groceries");
      const b = await addTransaction("Paint", "Home");
      const result = await txnService.bulkSetCategory([a, b], "Groceries");
      expect(result.changed).to.equal(1);
    });

    it("returns previous values for undo", async () => {
      const a = await addTransaction("Lumber", "Home");
      const b = await addTransaction("Paint", "Auto");
      const result = await txnService.bulkSetCategory([a, b], "Groceries");
      expect(result.previous).to.have.length(2);
      expect(result.previous.find((p) => p.id === a).category).to.equal("Home");
      expect(result.previous.find((p) => p.id === b).category).to.equal("Auto");
    });

    it("restores previous categories on undo", async () => {
      const a = await addTransaction("Lumber", "Home");
      const b = await addTransaction("Paint", "Auto");
      const result = await txnService.bulkSetCategory([a, b], "Groceries");
      await txnService.bulkRestoreCategories(result.previous);
      expect((await getCategory(a)).category).to.equal("Home");
      expect((await getCategory(b)).category).to.equal("Auto");
    });

    it("validates: empty ids rejects", async () => {
      try {
        await txnService.bulkSetCategory([], "Groceries");
        expect.fail("should have thrown");
      } catch (e) {
        expect(e.message).to.include("ids");
      }
    });

    it("validates: empty category rejects", async () => {
      try {
        await txnService.bulkSetCategory([1], "   ");
        expect.fail("should have thrown");
      } catch (e) {
        expect(e.message).to.include("category");
      }
    });
  });

  describe("bulk bucket", () => {
    let ruleCategoryId;

    beforeEach(async () => {
      await budgetRuleService.createBudgetRule("50-30-20", "Split", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ]);
      const rule = await budgetRuleService.getActiveBudgetRule();
      ruleCategoryId = rule.categories.find((c) => c.name === "Wants").id;
    });

    it("sets bucket override on all given transactions", async () => {
      const ids = [await addTransaction("Lumber"), await addTransaction("Paint")];
      const result = await txnService.bulkSetBucket(ids, ruleCategoryId);
      expect(result.changed).to.equal(2);
      for (const id of ids) {
        expect(await getBucketOverride(id)).to.equal(ruleCategoryId);
      }
    });

    it("counts only rows whose override actually changed", async () => {
      const a = await addTransaction("Lumber");
      const b = await addTransaction("Paint");
      await budgetRuleService.setTransactionRuleCategoryOverride(a, ruleCategoryId);
      const result = await txnService.bulkSetBucket([a, b], ruleCategoryId);
      expect(result.changed).to.equal(1);
    });

    it("clears bucket override when null is passed", async () => {
      const id = await addTransaction("Lumber");
      await budgetRuleService.setTransactionRuleCategoryOverride(id, ruleCategoryId);
      const result = await txnService.bulkSetBucket([id], null);
      expect(result.changed).to.equal(1);
      expect(await getBucketOverride(id)).to.be.null;
    });

    it("returns previous values for undo", async () => {
      const a = await addTransaction("Lumber");
      const b = await addTransaction("Paint");
      await budgetRuleService.setTransactionRuleCategoryOverride(a, ruleCategoryId);
      const result = await txnService.bulkSetBucket([a, b], ruleCategoryId);
      expect(result.previous).to.have.length(2);
      expect(result.previous.find((p) => p.id === a).ruleCategoryOverrideId).to.equal(ruleCategoryId);
      expect(result.previous.find((p) => p.id === b).ruleCategoryOverrideId).to.be.null;
    });

    it("restores previous bucket overrides on undo", async () => {
      const a = await addTransaction("Lumber");
      const b = await addTransaction("Paint");
      await budgetRuleService.setTransactionRuleCategoryOverride(a, ruleCategoryId);
      const result = await txnService.bulkSetBucket([a, b], null);
      await txnService.bulkRestoreBuckets(result.previous);
      expect(await getBucketOverride(a)).to.equal(ruleCategoryId);
      expect(await getBucketOverride(b)).to.be.null;
    });

    it("validates: empty ids rejects", async () => {
      try {
        await txnService.bulkSetBucket([], ruleCategoryId);
        expect.fail("should have thrown");
      } catch (e) {
        expect(e.message).to.include("ids");
      }
    });
  });
});
