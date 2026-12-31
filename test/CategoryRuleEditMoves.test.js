const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

// #770: editing a rule's category moves the rows the rule set; hand-set rows never move.
describe("CategoryRuleService: editing a rule moves its rows (#770)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;
  let dining;
  let merchandise;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rule-edit-moves"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    groceries = await createCategory("Groceries");
    dining = await createCategory("Dining");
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
      `SELECT category, original_category, pre_rule_category, category_source, reviewed
       FROM transactions WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  // A row the rule set: the bank said Merchandise, apply moved it to the rule's category.
  async function ruleSetRow(rule, options = {}) {
    const id = await insertTransaction(options);
    await rules.applyToExisting(rule.id);
    return id;
  }

  async function expectError(action, statusCode) {
    let error;
    try {
      await action();
    } catch (err) {
      error = err;
    }
    expect(error, String(action)).to.have.property("statusCode", statusCode);
  }

  describe("AC1 + AC3: counting the move counts exactly the rows the edit applies", () => {
    it("counts only rows this rule currently wins: no 'user', no 'bank', not rows another rule wins", async () => {
      const shortRule = await rules.addRule("VONS", groceries.id);
      const moved1 = await ruleSetRow(shortRule, { description: "VONS corner" });
      const moved2 = await ruleSetRow(shortRule, { description: "VONS plaza" });
      // Longer rule wins "VONS #2103": its rows are not the short rule's to move.
      const longRule = await rules.addRule("VONS #2103", dining.id);
      const contested = await ruleSetRow(longRule);
      // Hand-set rows never move.
      const handSet = await insertTransaction({
        description: "VONS corner",
        category: "Groceries",
        source: "user",
      });
      // A 'bank' row the rule would claim on import is not a row the rule set.
      const bankRow = await insertTransaction({ description: "VONS other" });
      // Already in the new category: nothing to change.
      const alreadyThere = await insertTransaction({
        description: "VONS market",
        category: "Dining",
        source: "rule",
      });

      const count = await rules.countRowsToMoveOnEdit(
        shortRule.id,
        "VONS",
        dining.id,
      );
      expect(count).to.equal(2);

      const { moved } = await rules.editRule(
        shortRule.id,
        "VONS",
        dining.id,
        "move",
      );
      // AC3: the count is exactly what the apply moved.
      expect(moved).to.equal(count);

      const [r1, r2, r3, r4, r5, r6] = await Promise.all([
        transaction(moved1),
        transaction(moved2),
        transaction(contested),
        transaction(handSet),
        transaction(bankRow),
        transaction(alreadyThere),
      ]);
      expect(r1).to.include({ category: "Dining", category_source: "rule" });
      expect(r2).to.include({ category: "Dining", category_source: "rule" });
      expect(r3).to.include({ category: "Dining", category_source: "rule" });
      // AC1: never 'user'.
      expect(r4).to.include({ category: "Groceries", category_source: "user" });
      expect(r5).to.include({ category: "Merchandise", category_source: "bank" });
      expect(r6).to.include({ category: "Dining", category_source: "rule" });
    });
  });

  describe("AC2: pre_rule_category survives the move", () => {
    it("keeps the row's original pre_rule_category while the category follows the rule", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const id = await ruleSetRow(rule, { description: "VONS corner" });

      await rules.editRule(rule.id, "VONS", dining.id, "move");

      expect(await transaction(id)).to.include({
        category: "Dining",
        pre_rule_category: "Merchandise",
        original_category: "Merchandise",
        category_source: "rule",
      });
    });
  });

  describe("the rows choice is explicit", () => {
    it("'keep' leaves existing rows alone and only changes future imports", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const kept = await ruleSetRow(rule, { description: "VONS corner" });
      const bankRow = await insertTransaction({ description: "VONS other" });

      const result = await rules.editRule(
        rule.id,
        "VONS",
        dining.id,
        "keep",
      );

      expect(result.moved).to.equal(0);
      expect(result.rule).to.include({ category_id: dining.id });
      expect(await transaction(kept)).to.include({
        category: "Groceries",
        category_source: "rule",
      });
      expect(await transaction(bankRow)).to.include({ category_source: "bank" });
    });

    it("returns the previous rule so callers can wire the same Undo mechanism", async () => {
      const rule = await rules.addRule("VONS", groceries.id);

      const result = await rules.editRule(rule.id, "VONS", dining.id, "move");

      expect(result.previous).to.include({
        pattern: "VONS",
        category_id: groceries.id,
        match_type: "contains",
      });
      expect(result.rule).to.include({
        id: rule.id,
        pattern: "VONS",
        category_id: dining.id,
      });
    });
  });

  describe("pattern edits leave existing rows alone, whichever choice", () => {
    it("moves nothing when the pattern changes, even with the 'move' choice", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const kept = await ruleSetRow(rule);

      const result = await rules.editRule(
        rule.id,
        "VONS #2103",
        dining.id,
        "move",
      );

      expect(result.moved).to.equal(0);
      expect(result.rule).to.include({
        pattern: "VONS #2103",
        category_id: dining.id,
      });
      expect(await transaction(kept)).to.include({
        category: "Groceries",
        category_source: "rule",
      });
    });

    it("reports zero rows to move for a pattern-changing edit", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      await ruleSetRow(rule);

      expect(
        await rules.countRowsToMoveOnEdit(rule.id, "VONS #2103", dining.id),
      ).to.equal(0);
      // The same pattern with only category changed still counts the rows.
      expect(
        await rules.countRowsToMoveOnEdit(rule.id, "vons", dining.id),
      ).to.equal(1);
    });

    it("treats a case or whitespace difference as the same match, so the move applies", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const moved = await ruleSetRow(rule, { description: "Vons corner" });

      const result = await rules.editRule(rule.id, " vons ", dining.id, "move");

      expect(result.moved).to.equal(1);
      expect(result.rule).to.include({ pattern: "vons" });
      expect(await transaction(moved)).to.include({ category: "Dining" });
    });
  });

  describe("untouched state (req 7)", () => {
    it("carries reviewed rows and their links with the rule, marking nothing", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const reviewed = await ruleSetRow(rule, {
        description: "VONS corner",
        reviewed: true,
      });
      await dbManager.runAsync(
        "UPDATE transactions SET rule_category_override_id = NULL, reviewed_date = '2026-03-16 10:00:00' WHERE id = ?",
        [reviewed],
      );

      await rules.editRule(rule.id, "VONS", dining.id, "move");

      expect(await transaction(reviewed)).to.include({
        category: "Dining",
        reviewed: 1,
        category_source: "rule",
      });
      const [row] = await dbManager.allAsync(
        "SELECT reviewed_date, rule_category_override_id FROM transactions WHERE id = ?",
        [reviewed],
      );
      expect(row.reviewed_date).to.equal("2026-03-16 10:00:00");
      expect(row.rule_category_override_id).to.equal(null);
    });
  });

  describe("validation and failure (route boundary helpers)", () => {
    it("rejects a blank pattern, a missing rule and a missing category", async () => {
      const rule = await rules.addRule("VONS", groceries.id);

      await expectError(
        () => rules.editRule(rule.id, "   ", dining.id, "move"),
        400,
      );
      await expectError(
        () => rules.editRule(99999, "VONS", dining.id, "move"),
        404,
      );
      await expectError(
        () => rules.editRule(rule.id, "TARGET", 99999, "move"),
        404,
      );

      expect(await rules.listRules()).to.have.length(1);
      const [stored] = await dbManager.allAsync(
        "SELECT pattern, category_id FROM category_rules WHERE id = ?",
        [rule.id],
      );
      expect(stored).to.include({ pattern: "VONS", category_id: groceries.id });
    });

    it("refuses a duplicate pattern without moving any row", async () => {
      const shortRule = await rules.addRule("VONS", groceries.id);
      await rules.addRule("VONS #2103", dining.id);
      const kept = await ruleSetRow(shortRule, { description: "VONS corner" });

      await expectError(
        () => rules.editRule(shortRule.id, "vonS #2103", merchandise.id, "move"),
        409,
      );

      expect(await transaction(kept)).to.include({ category: "Groceries" });
      expect(await rules.listRules()).to.have.length(2);
      expect(await rules.getById(shortRule.id)).to.include({
        pattern: "VONS",
        category_id: groceries.id,
      });
    });
  });

  describe("AC4 + req 5: undo restores the rule and the rows", () => {
    it("undoes a category move: rows return to the bank's value, the rule to its previous one", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const movedRow = await ruleSetRow(rule, { description: "VONS corner" });
      const handSet = await insertTransaction({
        description: "VONS corner",
        category: "Groceries",
        source: "user",
      });

      const { previous } = await rules.editRule(
        rule.id,
        "VONS",
        dining.id,
        "move",
      );
      const { restored } = await rules.undoRule(rule.id, {
        pattern: previous.pattern,
        categoryId: previous.category_id,
        matchType: previous.match_type,
      });

      expect(restored).to.deep.equal([{ id: movedRow, category: "Merchandise" }]);
      // AC2 through undo: the bank's value returns, not the intermediate Groceries.
      expect(await transaction(movedRow)).to.include({
        category: "Merchandise",
        category_source: "bank",
        pre_rule_category: null,
      });
      expect(await transaction(handSet)).to.include({
        category: "Groceries",
        category_source: "user",
      });
      const undoneRule = await rules.getById(rule.id);
      expect(undoneRule).to.include({
        pattern: "VONS",
        category_id: groceries.id,
        match_type: "contains",
      });
    });

    it("undoes a pattern edit: the rule comes back, the old rows stay where they are", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const kept = await ruleSetRow(rule);

      const { previous } = await rules.editRule(
        rule.id,
        "VONS CORNER",
        dining.id,
        "move",
      );
      const { restored } = await rules.undoRule(rule.id, {
        pattern: previous.pattern,
        categoryId: previous.category_id,
        matchType: previous.match_type,
      });

      expect(restored).to.deep.equal([]);
      expect(await transaction(kept)).to.include({
        category: "Groceries",
        category_source: "rule",
      });
      expect(await rules.getById(rule.id)).to.include({
        pattern: "VONS",
        category_id: groceries.id,
      });
    });

    it("keeps the 'Rule saved' undo intact: no payload deletes the rule as before", async () => {
      const id = await insertTransaction();
      const rule = await rules.addRule("VONS", groceries.id);
      const changed = await rules.applyToExisting(rule.id);
      expect(changed).to.have.length(1);

      const { restored } = await rules.undoRule(rule.id);

      expect(restored).to.deep.equal([{ id, category: "Merchandise" }]);
      expect(await rules.getById(rule.id)).to.equal(null);
    });
  });
});
