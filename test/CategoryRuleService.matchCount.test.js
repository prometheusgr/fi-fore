const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

// #832: a rule never files into Uncategorized.
describe("CategoryRuleService: rules and Uncategorized (#832)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rule-match-count"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    groceries = await createCategory("Groceries");
    await createCategory("Dining");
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
  } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -42, ?, ?, ?)
       RETURNING id`,
      [description, category, original, source],
    );
    return rows[0].id;
  }

  async function expectError(action, statusCode) {
    let error;
    try {
      await action();
    } catch (err) {
      error = err;
    }
    expect(error, "expected the call to throw").to.have.property(
      "statusCode",
      statusCode,
    );
    return error;
  }

  describe("a rule to Uncategorized is refused", () => {
    // Category names are case-insensitively unique (migration 46), so each
    // test creates its own spelling of Uncategorized in an otherwise fresh
    // case.

    it("refuses to save a new rule pointing at it", async () => {
      await insertTransaction({ description: "VONS corner" });
      const uncategorized = await createCategory("Uncategorized");
      const error = await expectError(
        () => rules.saveAndApply("VONS", uncategorized.id),
        400,
      );
      expect(error.message).to.match(/Uncategorized/);
      expect(await rules.listRules()).to.have.length(0);
    });

    it("refuses an edit to it, ignoring case", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const uncategorized = await createCategory("UNCATEGORIZED");

      const error = await expectError(
        () => rules.editRule(rule.id, "VONS", uncategorized.id, "keep"),
        400,
      );
      expect(error.message).to.match(/Uncategorized/);
      expect(await rules.getById(rule.id)).to.include({
        category_id: groceries.id,
      });
    });

    it("still accepts a category that merely resembles it", async () => {
      const rule = await rules.addRule("VONS", groceries.id);
      const lookalike = await createCategory("uncategorised");

      const edited = await rules.editRule(rule.id, "VONS", lookalike.id, "keep");

      expect(edited.rule).to.include({ category_id: lookalike.id });
    });
  });
});
