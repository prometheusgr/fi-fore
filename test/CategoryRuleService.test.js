const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("CategoryRuleService (#535)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;
  let merchandise;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rules"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    groceries = await createCategory("Groceries");
    merchandise = await createCategory("Merchandise");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function createCategory(name) {
    await services.categoryService.createCategory(name, null, 0);
    const all = await services.categoryService.getAllCategories();
    return all.find((c) => c.name === name);
  }

  async function insertTransaction({
    description = "VONS #2103",
    category = "Merchandise",
    original = "Merchandise",
    source = "bank",
    reviewed = false,
  } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source, reviewed)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -42, ?, ?, ?, ?)
       RETURNING id`,
      [description, category, original, source, reviewed ? 1 : 0],
    );
    return rows[0].id;
  }

  async function transaction(id) {
    const rows = await dbManager.allAsync(
      `SELECT category, original_category, category_source, reviewed
       FROM transactions WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  describe("adding, editing and removing rules", () => {
    it("adds a contains rule with a trimmed pattern", async () => {
      const rule = await rules.addRule("  VONS #2103 ", groceries.id);

      expect(rule).to.include({
        match_type: "contains",
        pattern: "VONS #2103",
        category_id: groceries.id,
      });
      expect(await rules.listRules()).to.have.length(1);
    });

    it("rejects a duplicate pattern, ignoring case and surrounding spaces", async () => {
      await rules.addRule("VONS #2103", groceries.id);

      let error;
      try {
        await rules.addRule(" vons #2103  ", merchandise.id);
      } catch (err) {
        error = err;
      }

      expect(error).to.have.property("statusCode", 409);
      expect(error.message).to.match(/already/i);
      expect(await rules.listRules()).to.have.length(1);
    });

    it("rejects a blank pattern and an unknown category", async () => {
      for (const [pattern, categoryId] of [
        ["   ", groceries.id],
        ["VONS", 99999],
      ]) {
        let error;
        try {
          await rules.addRule(pattern, categoryId);
        } catch (err) {
          error = err;
        }
        expect(error, `${pattern}/${categoryId}`).to.have.property(
          "statusCode",
        );
      }
      expect(await rules.listRules()).to.have.length(0);
    });

    it("edits a rule's pattern and category, rejecting a duplicate pattern", async () => {
      const vons = await rules.addRule("VONS #2103", groceries.id);
      await rules.addRule("TARGET", merchandise.id);

      const edited = await rules.updateRule(vons.id, "VONS", merchandise.id);
      expect(edited).to.include({ pattern: "VONS", category_id: merchandise.id });

      let error;
      try {
        await rules.updateRule(vons.id, "target", groceries.id);
      } catch (err) {
        error = err;
      }
      expect(error).to.have.property("statusCode", 409);
    });

    it("removes a rule", async () => {
      const rule = await rules.addRule("VONS #2103", groceries.id);

      await rules.removeRule(rule.id);

      expect(await rules.listRules()).to.deep.equal([]);
    });

    it("removing a rule reports how many rows keep the category it set", async () => {
      const rule = await rules.addRule("VONS #2103", groceries.id);
      const ruleSet = await insertTransaction();
      await rules.applyToExisting(rule.id);
      const handSet = await insertTransaction({ category: "Groceries", source: "user" });

      const { kept } = await rules.removeRule(rule.id);

      expect(kept).to.equal(1);
      expect(await transaction(ruleSet)).to.include({ category: "Groceries", category_source: "rule" });
      expect(await transaction(handSet)).to.include({ category_source: "user" });
    });

    it("lists rules with the rows each governs, skipping hand-set ones", async () => {
      await rules.addRule("VONS #2103", groceries.id);
      await rules.addRule("RALPHS", merchandise.id);
      await insertTransaction();
      await insertTransaction({ description: "vons #2103 " });
      await insertTransaction({ category: "Groceries", source: "user" });

      const all = await rules.listRulesWithCounts();

      expect(all.map((r) => [r.pattern, r.matches_now])).to.deep.equal([
        ["RALPHS", 0],
        ["VONS #2103", 2],
      ]);
    });

    it("reports a missing rule on edit and remove alike", async () => {
      for (const action of [
        () => rules.updateRule(99999, "VONS", groceries.id),
        () => rules.removeRule(99999),
      ]) {
        let error;
        try {
          await action();
        } catch (err) {
          error = err;
        }
        expect(error).to.have.property("statusCode", 404);
      }
    });
  });

  describe("matching", () => {
    it("matches case-insensitively and ignores surrounding whitespace", async () => {
      await rules.addRule("VONS #2103", groceries.id);
      const match = await rules.getMatcher();

      expect(match("  vons #2103 ")).to.include({
        category_id: groceries.id,
        category_name: "Groceries",
      });
      expect(match("VONS #2104")).to.equal(undefined);
      expect(match(null)).to.equal(undefined);
    });

    it("counts the 'bank' transactions a pattern would change, variants included", async () => {
      await insertTransaction({ description: "VONS #2103" });
      await insertTransaction({ description: " vons #2103  " });
      await insertTransaction({ description: "VONS #2103", category: "Groceries" });
      await insertTransaction({ description: "VONS #2103", source: "user" });
      await insertTransaction({ description: "VONS #2103 05/12" });

      expect(await rules.countMatches(" Vons #2103", groceries.id)).to.equal(3);
    });
  });

  describe("applying to existing transactions", () => {
    it("changes only 'bank' rows, sets 'rule', keeps original_category and reviewed", async () => {
      const bank = await insertTransaction();
      const reviewed = await insertTransaction({ reviewed: true });
      const user = await insertTransaction({ category: "Dining", source: "user" });
      const other = await insertTransaction({ description: "TARGET" });
      const rule = await rules.addRule("vons #2103", groceries.id);

      const changed = await rules.applyToExisting(rule.id);

      expect(changed).to.have.length(2);
      expect(await transaction(bank)).to.deep.equal({
        category: "Groceries",
        original_category: "Merchandise",
        category_source: "rule",
        reviewed: 0,
      });
      expect(await transaction(reviewed)).to.include({
        category: "Groceries",
        category_source: "rule",
        reviewed: 1,
      });
      expect(await transaction(user)).to.include({
        category: "Dining",
        category_source: "user",
      });
      expect(await transaction(other)).to.include({
        category: "Merchandise",
        category_source: "bank",
      });
    });

    it("undo restores the bank's category on the rows the rule changed", async () => {
      const bank = await insertTransaction();
      const user = await insertTransaction({ category: "Groceries", source: "user" });
      const rule = await rules.addRule("VONS #2103", groceries.id);
      await rules.applyToExisting(rule.id);

      const restored = await rules.undoApply(rule.id);

      expect(restored).to.deep.equal([{ id: bank, category: "Merchandise" }]);
      expect(await transaction(bank)).to.include({
        category: "Merchandise",
        category_source: "bank",
      });
      expect(await transaction(user)).to.include({
        category: "Groceries",
        category_source: "user",
      });
    });

    it("undo restores the category's current spelling when the bank's differs only in case", async () => {
      const id = await insertTransaction();
      await dbManager.runAsync(
        "UPDATE transactions SET original_category = ' merchandise' WHERE id = ?",
        [id],
      );
      const rule = await rules.addRule("VONS #2103", groceries.id);
      await rules.applyToExisting(rule.id);

      await rules.undoApply(rule.id);

      expect(await transaction(id)).to.include({ category: "Merchandise" });
    });

    it("undo restores the renamed category when a rename came first", async () => {
      const id = await insertTransaction({
        category: "Groceries",
        original: "Groceries",
      });
      await services.categoryService.renameCategory(groceries.id, "Food at home");
      const rule = await rules.addRule("VONS #2103", merchandise.id);

      await rules.applyToExisting(rule.id);
      await rules.undoApply(rule.id);

      expect(await transaction(id)).to.include({
        category: "Food at home",
        category_source: "bank",
      });
    });

    it("undo restores the renamed category when a rename comes after the rule", async () => {
      const id = await insertTransaction({
        category: "Groceries",
        original: "Groceries",
      });
      const rule = await rules.addRule("VONS #2103", merchandise.id);
      await rules.applyToExisting(rule.id);

      await services.categoryService.renameCategory(groceries.id, "Food at home");
      await rules.undoApply(rule.id);

      expect(await transaction(id)).to.include({
        category: "Food at home",
        category_source: "bank",
      });
    });
  });

  describe("hand-set categories", () => {
    it("editing a transaction's category sets 'user'", async () => {
      const id = await insertTransaction();

      await services.transactionService.updateTransactionCategory(id, "Groceries");

      expect(await transaction(id)).to.include({
        category: "Groceries",
        category_source: "user",
      });
    });

    it("a rule never overwrites a hand-set category", async () => {
      const id = await insertTransaction();
      await services.transactionService.updateTransactionCategory(id, "Dining");
      const rule = await rules.addRule("VONS #2103", groceries.id);

      expect(await rules.applyToExisting(rule.id)).to.have.length(0);
      expect(await transaction(id)).to.include({ category: "Dining" });
    });
  });

  describe("categories the rules point at", () => {
    it("renaming a category keeps its rules working", async () => {
      const id = await insertTransaction();
      const rule = await rules.addRule("VONS #2103", groceries.id);

      await services.categoryService.renameCategory(groceries.id, "Food at home");

      const match = await rules.getMatcher();
      expect(match("VONS #2103")).to.include({ category_name: "Food at home" });
      expect(await rules.applyToExisting(rule.id)).to.have.length(1);
      expect(await transaction(id)).to.include({ category: "Food at home" });
    });

    it("deleting a category used by rules is refused with the count", async () => {
      await rules.addRule("VONS #2103", groceries.id);
      await rules.addRule("RALPHS", groceries.id);

      const result = await services.categoryService.deleteCategory(groceries.id);

      expect(result.success).to.equal(false);
      expect(result.message).to.include("used by 2 rules");
      expect(result.ruleCount).to.equal(2);
      const names = (await services.categoryService.getAllCategories()).map(
        (c) => c.name,
      );
      expect(names).to.include("Groceries");
    });

    it("deleting a category used by rules and transactions reports both counts", async () => {
      await rules.addRule("VONS #2103", groceries.id);
      await insertTransaction({ category: "Groceries" });
      await insertTransaction({ category: "Groceries" });

      const result = await services.categoryService.deleteCategory(groceries.id);

      expect(result.success).to.equal(false);
      expect(result.message).to.include("used by 1 rule and 2 transaction(s)");
    });

    it("deleting a category only a rule-changed transaction would undo to is refused (#724)", async () => {
      const id = await insertTransaction();
      await dbManager.runAsync(
        "UPDATE transactions SET pre_rule_category = 'Groceries' WHERE id = ?",
        [id],
      );

      const result = await services.categoryService.deleteCategory(groceries.id);

      expect(result.success).to.equal(false);
      expect(result.message).to.include("1 transaction(s)");
    });

    it("deleting a category no rule uses still works", async () => {
      await rules.addRule("VONS #2103", groceries.id);

      const result = await services.categoryService.deleteCategory(merchandise.id);

      expect(result.success).to.equal(true);
    });
  });
});
