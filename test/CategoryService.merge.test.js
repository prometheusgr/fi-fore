const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2478: Merge into… retires a used category; its charges, plan lines, rules and children move in one go, and Undo puts them back.
describe("CategoryService merge with Undo (#2478)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let categories;
  let expense;
  let needs;
  let wants;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-merge"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    categories = services.categoryService;
    expense = (await categories.getAllCategories()).find((c) => c.name === "Expense");
    const buckets = await services.budgetRuleService.getBucketOptions();
    needs = buckets.find((b) => b.name === "Needs");
    wants = buckets.find((b) => b.name === "Wants");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const idOf = async (name) => (await categories.getAllCategories()).find((c) => c.name === name)?.id;

  async function create(name, parentId = expense.id) {
    await categories.createCategory(name, parentId);
    return idOf(name);
  }

  async function charge(category, description = "CAFE LUNA", preRule = null) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions (date, description, amount, category, original_category, pre_rule_category)
       VALUES ('2026-11-15', ?, -4.5, ?, ?, ?) RETURNING id`,
      [description, category, category, preRule],
    );
    return rows[0].id;
  }

  const categoryOf = async (id) => (await dbManager.getAsync("SELECT category, pre_rule_category FROM transactions WHERE id = ?", [id]));
  const planCategory = async (id) => (await dbManager.getAsync("SELECT category FROM forecasts WHERE id = ?", [id])).category;
  const ruleCategory = async (id) => Number((await dbManager.getAsync("SELECT category_id FROM category_rules WHERE id = ?", [id])).category_id);
  const parentOf = async (id) => (await categories.getCategoryById(id)).parent_id;
  const ownMapping = (id) => dbManager.getAsync("SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ?", [id]);

  async function plan(category) {
    const rows = await dbManager.allAsync("INSERT INTO forecasts (category, amount, frequency) VALUES (?, 30, 'monthly') RETURNING id", [category]);
    return rows[0].id;
  }

  async function seedCoffee() {
    const restaurants = await create("Eating Out");
    const coffee = await create("Coffee");
    await services.budgetRuleService.setCategoryBucket(coffee, needs.id);
    const charges = [await charge("Coffee"), await charge(" coffee ")];
    const ruled = await charge("Eating Out", "BEAN BAR", "Coffee");
    const planLine = await plan("Coffee");
    const rule = await services.categoryRuleService.addRule("CAFE LUNA", coffee);
    return { restaurants, coffee, charges, ruled, planLine, rule };
  }

  it("moves charges, plan lines and rules to the target and removes the category, counting what moved", async () => {
    const { restaurants, coffee, charges, ruled, planLine, rule } = await seedCoffee();

    const merged = await categories.mergeCategory(coffee, restaurants, "target");

    expect(merged.counts).to.deep.equal({ charges: 2, planItems: 1, rules: 1, children: 0 });
    expect(merged.targetName).to.equal("Eating Out");
    expect(await idOf("Coffee")).to.equal(undefined);
    for (const id of charges) expect((await categoryOf(id)).category).to.equal("Eating Out");
    expect((await categoryOf(ruled)).pre_rule_category).to.equal("Eating Out");
    expect(await planCategory(planLine)).to.equal("Eating Out");
    expect(await ruleCategory(rule.id)).to.equal(restaurants);
    expect(await ownMapping(coffee)).to.not.be.ok;
  });

  it("Undo restores the category, its bucket, and every charge, plan line and rule that moved", async () => {
    const { restaurants, coffee, charges, ruled, planLine, rule } = await seedCoffee();
    const before = await charge("Eating Out", "TACO WINDOW");

    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    const restored = await categories.undoMerge(merged.undo);

    const back = await idOf("Coffee");
    expect(restored.id).to.equal(back);
    expect(await parentOf(back)).to.equal(expense.id);
    expect(Number((await ownMapping(back)).rule_category_id)).to.equal(needs.id);
    for (const id of charges) expect((await categoryOf(id)).category).to.equal("Coffee");
    expect((await categoryOf(ruled)).pre_rule_category).to.equal("Coffee");
    expect(await planCategory(planLine)).to.equal("Coffee");
    expect(await ruleCategory(rule.id)).to.equal(back);
    expect((await categoryOf(before)).category).to.equal("Eating Out");
  });

  it("moves an account's default category to the target, and Undo puts it back (#2686)", async () => {
    const { restaurants, coffee } = await seedCoffee();
    const { accountId } = await services.accountService.createAccount("Coffee card", "credit");
    await services.accountService.setImportSettings(accountId, { defaultCategoryId: coffee });
    const defaultOf = async () => (await dbManager.getAsync("SELECT default_category_id FROM accounts WHERE id = ?", [accountId])).default_category_id;

    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    expect(await defaultOf()).to.equal(restaurants);

    const restored = await categories.undoMerge(JSON.parse(JSON.stringify(merged.undo)));
    expect(await defaultOf()).to.equal(restored.id);
  });

  it("moves a parent's children under the target, or keeps them where the parent stood", async () => {
    const restaurants = await create("Eating Out");
    const food = await create("Treats");
    const snacks = await create("Sweets", food);
    const lunch = await create("Brunch", food);

    const merged = await categories.mergeCategory(food, restaurants, "target");
    expect(merged.counts.children).to.equal(2);
    expect(await parentOf(snacks)).to.equal(restaurants);
    expect(await parentOf(lunch)).to.equal(restaurants);

    const back = (await categories.undoMerge(merged.undo)).id;
    expect(await parentOf(snacks)).to.equal(back);

    const kept = await categories.mergeCategory(back, restaurants, "keep");
    expect(await parentOf(snacks)).to.equal(expense.id);
    expect(kept.counts.children).to.equal(2);
  });

  it("folds same-month notes into the target and Undo splits them again", async () => {
    const { restaurants, coffee } = await seedCoffee();
    await dbManager.runAsync("INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2026-11', 'Coffee', 'cut back'), ('2026-11', 'Eating Out', 'birthday'), ('2026-10', 'Coffee', 'new grinder')");

    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    const notes = await dbManager.allAsync("SELECT month, category, notes FROM category_reconciliation_notes ORDER BY month");
    expect(notes).to.deep.equal([
      { month: "2026-10", category: "Eating Out", notes: "new grinder" },
      { month: "2026-11", category: "Eating Out", notes: "birthday\n\ncut back" },
    ]);

    await categories.undoMerge(merged.undo);
    const split = await dbManager.allAsync("SELECT month, category, notes FROM category_reconciliation_notes ORDER BY month, category");
    expect(split).to.deep.equal([
      { month: "2026-10", category: "Coffee", notes: "new grinder" },
      { month: "2026-11", category: "Coffee", notes: "cut back" },
      { month: "2026-11", category: "Eating Out", notes: "birthday" },
    ]);
  });

  it("Undo leaves rows re-filed since where the user put them, and follows a renamed target", async () => {
    const { restaurants, coffee, charges, planLine } = await seedCoffee();
    const groceries = await create("Pantry");
    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    await dbManager.runAsync("UPDATE transactions SET category = 'Pantry' WHERE id = ?", [charges[0]]);
    await categories.renameCategory(restaurants, "Dining");

    await categories.undoMerge(merged.undo);

    expect((await categoryOf(charges[0])).category).to.equal("Pantry");
    expect((await categoryOf(charges[1])).category).to.equal("Coffee");
    expect(await planCategory(planLine)).to.equal("Coffee");
    expect(groceries).to.be.a("number");
  });

  it("Undo leaves a child moved since where it is, and never makes a loop", async () => {
    const treats = await create("Treats");
    const sweets = await create("Sweets", treats);
    const cocoa = await create("Cocoa", sweets);
    const fudge = await create("Fudge", sweets);
    const merged = await categories.mergeCategory(sweets, treats, "keep");
    expect(merged.undo.childParentId).to.equal(treats);
    await categories.updateCategoryParent(cocoa, null);

    const back = (await categories.undoMerge(merged.undo)).id;
    expect(await parentOf(cocoa)).to.equal(null);
    expect(await parentOf(fudge)).to.equal(back);

    const again = await categories.mergeCategory(back, treats, "keep");
    const crafted = { ...again.undo, childParentId: expense.id, childIds: [...again.undo.childIds, treats] };
    const third = (await categories.undoMerge(crafted)).id;
    expect(await parentOf(third)).to.equal(treats);
    expect(await parentOf(treats)).to.equal(expense.id);
  });

  it("Undo keeps a target note edited since, and still gives the source its note back", async () => {
    const { restaurants, coffee } = await seedCoffee();
    await dbManager.runAsync("INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2026-11', 'Coffee', 'cut back'), ('2026-11', 'Eating Out', 'birthday')");
    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    await dbManager.runAsync("UPDATE category_reconciliation_notes SET notes = 'rewritten' WHERE category = 'Eating Out'");

    await categories.undoMerge(merged.undo);

    const notes = await dbManager.allAsync("SELECT category, notes FROM category_reconciliation_notes ORDER BY category");
    expect(notes).to.deep.equal([
      { category: "Coffee", notes: "cut back" },
      { category: "Eating Out", notes: "rewritten" },
    ]);
  });

  it("folds two spellings of the merged category's notes in one month into one", async () => {
    const { restaurants, coffee } = await seedCoffee();
    await dbManager.runAsync("INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2026-11', 'Coffee', 'cut back'), ('2026-11', 'coffee ', 'beans')");

    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    expect(await dbManager.allAsync("SELECT category, notes FROM category_reconciliation_notes")).to.deep.equal([
      { category: "Eating Out", notes: "cut back\n\nbeans" },
    ]);

    await categories.undoMerge(merged.undo);
    expect(await dbManager.allAsync("SELECT category, notes FROM category_reconciliation_notes")).to.deep.equal([
      { category: "Coffee", notes: "cut back\n\nbeans" },
    ]);
  });

  it("refuses itself, a category under it, a required category and a missing target, changing nothing", async () => {
    const food = await create("Treats");
    const snacks = await create("Sweets", food);
    const attempts = [
      [food, food, 400],
      [food, snacks, 400],
      [expense.id, food, 400],
      [food, 999999, 404],
    ];
    for (const [source, target, status] of attempts) {
      let error;
      try {
        await categories.mergeCategory(source, target, "target");
      } catch (err) {
        error = err;
      }
      expect(error?.statusCode, `${source} into ${target}`).to.equal(status);
    }
    expect(await parentOf(snacks)).to.equal(food);
  });

  it("rolls the whole merge back when a step fails", async () => {
    const { restaurants, coffee, charges } = await seedCoffee();
    await dbManager.runAsync(
      "CREATE TRIGGER fail_category_delete BEFORE DELETE ON categories BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );

    let error;
    try {
      await categories.mergeCategory(coffee, restaurants, "target");
    } catch (err) {
      error = err;
    }
    await dbManager.runAsync("DROP TRIGGER fail_category_delete");

    expect(error).to.be.ok;
    expect(await idOf("Coffee")).to.equal(coffee);
    expect((await categoryOf(charges[0])).category).to.equal("Coffee");
    expect(Number((await ownMapping(coffee)).rule_category_id)).to.equal(needs.id);
  });

  it("refuses Undo when the name was taken since, changing nothing", async () => {
    const { restaurants, coffee, charges } = await seedCoffee();
    const merged = await categories.mergeCategory(coffee, restaurants, "target");
    await create("Coffee");

    let error;
    try {
      await categories.undoMerge(merged.undo);
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(409);
    expect((await categoryOf(charges[0])).category).to.equal("Eating Out");
  });

  describe("rule offer and buckets after a merge", () => {
    it("the moved rule governs its charges in the target: no offer to change or add a rule", async () => {
      const { restaurants, coffee, charges } = await seedCoffee();
      await categories.mergeCategory(coffee, restaurants, "target");

      expect(await services.categoryRuleService.getOffer(charges[0])).to.equal(null);
      const matcher = await services.categoryRuleService.getMatcher();
      expect(Number(matcher("CAFE LUNA #12").category_id)).to.equal(restaurants);
    });

    it("moved charges and children count toward the target's bucket, and the bucket cache matches a rebuild", async () => {
      const restaurants = await create("Eating Out");
      await services.budgetRuleService.setCategoryBucket(restaurants, wants.id);
      const food = await create("Treats");
      await services.budgetRuleService.setCategoryBucket(food, needs.id);
      const snacks = await create("Sweets", food);

      await categories.mergeCategory(food, restaurants, "target");

      const snacksRow = (await categories.getAllCategoriesWithBuckets()).find((c) => c.id === snacks);
      expect(snacksRow.effectiveBucket).to.include({ kind: "bucket", name: "Wants", inheritedFrom: "Eating Out" });
      const cached = await dbManager.allAsync("SELECT original_category_id, mapped_rule_category_id FROM effective_category_mappings ORDER BY original_category_id");
      await dbManager.executeTransaction(async () => {
        await dbManager.runAsync("DELETE FROM effective_category_mappings");
        const { REBUILD_EFFECTIVE_MAPPINGS_SQL } = require("../dist/database/effectiveMappingsSql");
        await dbManager.runAsync(REBUILD_EFFECTIVE_MAPPINGS_SQL);
      });
      const rebuilt = await dbManager.allAsync("SELECT original_category_id, mapped_rule_category_id FROM effective_category_mappings ORDER BY original_category_id");
      expect(cached).to.deep.equal(rebuilt);
      expect(cached.some((row) => Number(row.original_category_id) === food)).to.equal(false);
    });
  });

  // #2520: a failing step leaves neither a category without its bucket nor a bucket without its category.
  describe("delete and restore in one transaction (#2520)", () => {
    it("a failing delete keeps the category's bucket", async () => {
      const pottery = await create("Pottery");
      await services.budgetRuleService.setCategoryBucket(pottery, needs.id);
      await dbManager.runAsync("CREATE TRIGGER fail_category_delete BEFORE DELETE ON categories BEGIN SELECT RAISE(ABORT, 'boom'); END");

      const result = await categories.deleteCategory(pottery);
      await dbManager.runAsync("DROP TRIGGER fail_category_delete");

      expect(result.success).to.equal(false);
      expect(Number((await ownMapping(pottery)).rule_category_id)).to.equal(needs.id);
    });

    it("a failing restore leaves no category behind", async () => {
      await dbManager.runAsync("CREATE TRIGGER fail_mapping BEFORE INSERT ON category_rule_mappings BEGIN SELECT RAISE(ABORT, 'boom'); END");

      let error;
      try {
        await categories.restoreCategory({ name: "Pottery", parentId: expense.id, sortOrder: 0, mapping: { ruleCategoryId: needs.id, assumed: false } });
      } catch (err) {
        error = err;
      }
      await dbManager.runAsync("DROP TRIGGER fail_mapping");

      expect(error).to.be.ok;
      expect(await idOf("Pottery")).to.equal(undefined);
    });
  });
});
