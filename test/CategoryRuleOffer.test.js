const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Category rule offer, save and undo (#538)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;
  let merchandise;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rule-offer"),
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
    category = "Uncategorized",
    source = "bank",
  } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -42, ?, ?, ?)
       RETURNING id`,
      [description, category, category, source],
    );
    return rows[0].id;
  }

  async function editByHand(category = "Groceries", opts = {}) {
    const id = await insertTransaction(opts);
    await services.transactionService.updateTransactionCategory(id, category);
    return id;
  }

  async function categoryOf(id) {
    const rows = await dbManager.allAsync(
      "SELECT category, category_source FROM transactions WHERE id = ?",
      [id],
    );
    return rows[0];
  }

  describe("getOffer", () => {
    it("offers the edited row's description and category, counting the other rows a rule would change", async () => {
      const edited = await editByHand();
      await insertTransaction();
      await insertTransaction({ description: " vons #2103 " });
      await insertTransaction({ description: "VONS #9999" });

      expect(await rules.getOffer(edited)).to.deep.equal({
        variant: "new",
        transactionId: edited,
        description: "VONS #2103",
        pattern: "VONS",
        categoryId: groceries.id,
        categoryName: "Groceries",
        count: 3,
        handSetCount: 0,
        examples: ["VONS #9999"],
        coversEdited: true,
        bucket: { kind: "bucket", name: "Needs", assumed: true },
        bucketMove: { amount: 126, from: "Wants" },
      });
    });

    it("prefills the trimmed suggestion and counts what it would change (#767)", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #2103 05/12" });
      await insertTransaction({ description: "VONS #2103 05/19" });
      await insertTransaction({ description: "VONS #2104 05/20" });
      await insertTransaction({ description: "TARGET" });

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({
        description: "VONS #2103 05/12",
        pattern: "VONS",
        count: 2,
        coversEdited: true,
      });
      expect(offer.examples).to.have.members(["VONS #2103 05/19", "VONS #2104 05/20"]);
    });

    it("counts other hand-set rows that a rule leaves alone", async () => {
      const edited = await editByHand();
      await editByHand("Merchandise");
      await editByHand("Groceries");

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({ count: 0, handSetCount: 1 });
    });

    it("offers nothing for Uncategorized", async () => {
      const edited = await editByHand("Uncategorized");
      await insertTransaction({ category: "Merchandise" });

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers nothing for a blank description", async () => {
      const edited = await editByHand("Groceries", { description: "   " });

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers nothing when a rule for this description already exists", async () => {
      await rules.addRule("vons #2103", groceries.id);
      const edited = await editByHand();

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers nothing for a missing transaction", async () => {
      expect(await rules.getOffer(99999)).to.equal(null);
    });
  });

  // #772: hand-editing a row a rule categorized offers to change the rule, not to add a second one.
  describe("change-your-rule variant (#772)", () => {
    // A bank row the rule has applied to: the bank's value is what Undo returns to.
    async function ruleSetRow(ruleId, options = {}) {
      const id = await insertTransaction(options);
      await rules.applyToExisting(ruleId);
      return id;
    }

    // addRule is contains; the tie tests need an exact rule for the same pattern text.
    async function addExactRule(pattern, categoryId) {
      const rows = await dbManager.allAsync(
        `INSERT INTO category_rules (match_type, pattern, category_id)
         VALUES ('exact', ?, ?) RETURNING id`,
        [pattern, categoryId],
      );
      return rows[0].id;
    }

    it("offers to change the rule when the pick differs from its category", async () => {
      const dining = await createCategory("Dining");
      const rule = await rules.addRule("VONS", groceries.id);
      await ruleSetRow(rule.id, { description: "VONS #4444" });
      const edited = await editByHand("Dining");

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({
        variant: "change",
        transactionId: edited,
        description: "VONS #2103",
        pattern: "VONS",
        categoryId: dining.id,
        categoryName: "Dining",
        count: 1,
        handSetCount: 0,
        coversEdited: true,
        ruleId: rule.id,
      });
      expect(offer.examples).to.deep.equal([]);
    });

    it("counts only rows the rule set and still wins: no user, no bank, not the target, not the edited row", async () => {
      // The offer joins the pick to a category, so it must exist even though its id is not asserted.
      await createCategory("Dining");
      const rule = await rules.addRule("VONS", groceries.id);
      await ruleSetRow(rule.id, { description: "VONS a" });
      await ruleSetRow(rule.id, { description: "VONS b" });
      await insertTransaction({ description: "VONS c" });
      await insertTransaction({ description: "VONS d", category: "Groceries", source: "user" });
      await insertTransaction({ description: "VONS e", category: "Dining", source: "rule" });
      const edited = await editByHand("Dining");

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({ variant: "change", ruleId: rule.id });
      expect(offer.count).to.equal(2);
    });

    it("offers the longer rule that set the row, not a shadowing one", async () => {
      await createCategory("Dining");
      const shortRule = await rules.addRule("VONS", groceries.id);
      const longRule = await rules.addRule("VONS #2103", merchandise.id);
      await ruleSetRow(longRule.id, { description: "VONS #2103 05/19" });
      await ruleSetRow(shortRule.id, { description: "VONS corner" });
      const edited = await editByHand("Dining", { description: "VONS #2103 05/12" });

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({
        variant: "change",
        ruleId: longRule.id,
        pattern: "VONS #2103",
        count: 1,
      });
    });

    it("on a length tie the exact rule wins and is the one offered", async () => {
      await createCategory("Dining");
      const exactId = await addExactRule("VONS", groceries.id);
      const containsId = await rules.addRule("VONS", merchandise.id);
      await insertTransaction({ description: "VONS" });
      await rules.applyToExisting(exactId);
      const edited = await editByHand("Dining", { description: "VONS" });

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({ variant: "change", ruleId: exactId, count: 1 });
      expect(offer.ruleId).to.not.equal(containsId);
    });

    it("offers nothing when the governing rule already has the picked category", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      await ruleSetRow(rule.id, { description: "VONS #4444" });
      const edited = await editByHand("Groceries");

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers nothing when the pick matches the winner but not a shadowing rule", async () => {
      const exactId = await addExactRule("VONS", groceries.id);
      await rules.addRule("VONS", merchandise.id);
      await rules.applyToExisting(exactId);
      const edited = await editByHand("Groceries", { description: "VONS" });

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers nothing for an Uncategorized pick even when a different-category rule exists", async () => {
      await rules.addRule("VONS", groceries.id);
      const edited = await editByHand("Uncategorized");

      expect(await rules.getOffer(edited)).to.equal(null);
    });

    it("offers a new rule when the row's rule was removed since", async () => {
      const dining = await createCategory("Dining");
      const rule = await rules.addRule("VONS", groceries.id);
      await ruleSetRow(rule.id, { description: "VONS #4444" });
      await rules.removeRule(rule.id);
      const edited = await editByHand("Dining");

      const offer = await rules.getOffer(edited);

      expect(offer).to.include({
        variant: "new",
        description: "VONS #2103",
        pattern: "VONS",
        categoryId: dining.id,
        count: 0,
      });
    });
  });

  describe("previewOffer (#767)", () => {
    it("counts what the pattern in the field would change, the edited row excluded", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #2103 05/12" });
      await insertTransaction({ description: "VONS #2103 05/19" });
      await insertTransaction({ description: "vons express" });
      await insertTransaction({ description: "TARGET" });

      const preview = await rules.previewOffer(edited, " vons ");

      expect(preview).to.include({ pattern: "vons", count: 2, handSetCount: 0, coversEdited: true });
    });

    it("counts hand-set rows apart: they stay as they are", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #1" });
      await editByHand("Merchandise", { description: "VONS #2" });
      await insertTransaction({ description: "VONS #3" });

      const preview = await rules.previewOffer(edited, "VONS");

      expect(preview).to.include({ count: 1, handSetCount: 1 });
    });

    it("leaves out rows a longer rule would take", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #1" });
      await insertTransaction({ description: "VONS GAS #2" });
      await insertTransaction({ description: "VONS #3" });
      await rules.addRule("VONS GAS", (await createCategory("Fuel")).id);

      const preview = await rules.previewOffer(edited, "VONS");

      expect(preview.count).to.equal(1);
      expect(preview.examples).to.deep.equal(["VONS #3"]);
    });

    it("shows at most 3 other distinct descriptions, not the edited row's own", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #1" });
      for (const description of ["VONS #1", "VONS #2", "VONS #2", "Vons #2", "VONS #3", "VONS #4", "VONS #5"]) {
        await insertTransaction({ description });
      }

      const preview = await rules.previewOffer(edited, "VONS");

      expect(preview.count).to.equal(7);
      expect(preview.examples).to.have.length(3);
      expect(new Set(preview.examples.map((e) => e.toLowerCase())).size).to.equal(3);
      expect(preview.examples).to.not.include("VONS #1");
    });

    it("says when the pattern no longer matches the row just edited", async () => {
      const edited = await editByHand("Groceries", { description: "VONS #1" });
      await insertTransaction({ description: "TARGET" });

      const preview = await rules.previewOffer(edited, "TARGET");

      expect(preview).to.include({ count: 1, coversEdited: false });
    });

    it("treats % and _ in the pattern as plain text", async () => {
      const edited = await editByHand("Groceries", { description: "50% OFF" });
      await insertTransaction({ description: "50X OFF" });

      expect((await rules.previewOffer(edited, "50%")).count).to.equal(0);
    });

    it("rejects a blank pattern", async () => {
      const edited = await editByHand();

      let error;
      try {
        await rules.previewOffer(edited, "   ");
      } catch (err) {
        error = err;
      }
      expect(error.name).to.equal("ValidationError");
    });

    it("fails for a missing transaction", async () => {
      let error;
      try {
        await rules.previewOffer(99999, "VONS");
      } catch (err) {
        error = err;
      }
      expect(error.name).to.equal("NotFoundError");
    });
  });

  describe("saveAndApply", () => {
    it("saves the rule and moves the bank-set matches, reporting each changed row", async () => {
      const edited = await editByHand();
      const other = await insertTransaction();

      const { rule, changed } = await rules.saveAndApply(" VONS #2103 ", groceries.id);

      expect(rule).to.include({ pattern: "VONS #2103", category_id: groceries.id });
      expect(changed).to.deep.equal([{ id: other, category: "Groceries" }]);
      expect(await categoryOf(other)).to.deep.equal({
        category: "Groceries",
        category_source: "rule",
      });
      expect(await categoryOf(edited)).to.include({ category_source: "user" });
    });

    it("stores no rule when the apply fails", async () => {
      await insertTransaction();
      await dbManager.runAsync(`
        CREATE TRIGGER fail_rule_apply BEFORE UPDATE OF category ON transactions
        BEGIN SELECT RAISE(ABORT, 'apply failed'); END;`);

      let error;
      try {
        await rules.saveAndApply("VONS #2103", groceries.id);
      } catch (err) {
        error = err;
      }

      expect(error?.message).to.contain("apply failed");
      expect(await rules.listRules()).to.have.length(0);
    });
  });

  describe("undoRule", () => {
    it("puts the rows back and deletes the rule", async () => {
      const other = await insertTransaction();
      const { rule } = await rules.saveAndApply("VONS #2103", groceries.id);

      const { restored } = await rules.undoRule(rule.id);

      expect(restored).to.deep.equal([{ id: other, category: "Uncategorized" }]);
      expect(await categoryOf(other)).to.deep.equal({
        category: "Uncategorized",
        category_source: "bank",
      });
      expect(await rules.listRules()).to.have.length(0);
    });

    it("reports a missing rule as not found", async () => {
      let error;
      try {
        await rules.undoRule(99999);
      } catch (err) {
        error = err;
      }

      expect(error?.code).to.equal("NOT_FOUND");
    });
  });
});
