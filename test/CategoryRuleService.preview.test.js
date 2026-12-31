const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

// #2479: a rule written on its category says what it matches before Save, and from where charges would move.
describe("CategoryRuleService: a rule's evidence before Save (#2479)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;
  let dining;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("category-rule-preview"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    groceries = await createCategory("Groceries");
    dining = await createCategory("Dining");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function createCategory(name) {
    await services.categoryService.createCategory(name, null, 0);
    return (await services.categoryService.getAllCategories()).find((c) => c.name === name);
  }

  async function insert(description, category, date, source = "bank") {
    await dbManager.runAsync(
      `INSERT INTO transactions (date, description, amount, category, original_category, category_source)
       VALUES (?, ?, -20, ?, ?, ?)`,
      [date, description, category, category, source],
    );
  }

  it("counts what a new rule matches now, the dates, what's already here and where the rest move from", async () => {
    await insert("VONS #2103", "Groceries", "2026-09-05");
    await insert("VONS #2103", "Groceries", "2026-10-05");
    await insert("Vons Market", "Uncategorized", "2026-12-05");
    await insert("VONS #9", "Dining", "2026-11-01", "user");

    const preview = await rules.previewRule("vons", groceries.id);

    expect(preview).to.deep.equal({
      matches: 3,
      descriptions: ["VONS #2103", "Vons Market"],
      otherDescriptions: 0,
      firstDate: "2026-09-05",
      lastDate: "2026-12-05",
      alreadyHere: 2,
      moves: [{ from: "Uncategorized", count: 1 }],
      handSet: 1,
      categoryName: "Groceries",
    });
  });

  it("names the three most common descriptions and counts the others", async () => {
    for (const d of ["CAFE A", "CAFE A", "CAFE B", "CAFE C", "CAFE D"]) await insert(d, "Dining", "2026-12-01");

    const preview = await rules.previewRule("cafe", dining.id);

    expect(preview.descriptions).to.deep.equal(["CAFE A", "CAFE B", "CAFE C"]);
    expect(preview.otherDescriptions).to.equal(1);
    expect(preview.alreadyHere).to.equal(5);
    expect(preview.moves).to.deep.equal([]);
  });

  it("moves nothing when an edit changes the pattern", async () => {
    await insert("VONS #2103", "Uncategorized", "2026-12-01");
    const { rule } = await rules.saveAndApply("VONS", groceries.id);

    const preview = await rules.previewRule("VONS #2103", groceries.id, rule.id);

    expect(preview.matches).to.equal(1);
    expect(preview.moves).to.deep.equal([]);
  });

  it("counts the charges a shortened pattern takes, not losing them to the rule's own stored pattern", async () => {
    await insert("VONS #2103 STORE", "Uncategorized", "2026-12-01");
    await insert("VONS #9 STORE", "Uncategorized", "2026-12-02");
    const { rule } = await rules.saveAndApply("VONS #2103", groceries.id);

    const preview = await rules.previewRule("VONS", groceries.id, rule.id);

    expect(preview.matches).to.equal(2);
    expect(preview.alreadyHere).to.equal(1);
  });

  it("lists the rule's own rows as moving when an edit changes only the category", async () => {
    await insert("VONS #2103", "Uncategorized", "2026-12-01");
    await insert("VONS #2104", "Uncategorized", "2026-12-02");
    const { rule } = await rules.saveAndApply("VONS", groceries.id);

    const preview = await rules.previewRule("VONS", dining.id, rule.id);

    expect(preview.matches).to.equal(2);
    expect(preview.alreadyHere).to.equal(0);
    expect(preview.moves).to.deep.equal([{ from: "Groceries", count: 2 }]);
    expect(preview.categoryName).to.equal("Dining");
  });

  it("matches nothing and says so with no dates", async () => {
    const preview = await rules.previewRule("NOTHING HERE", groceries.id);

    expect(preview.matches).to.equal(0);
    expect(preview.firstDate).to.equal(null);
    expect(preview.descriptions).to.deep.equal([]);
  });
});
