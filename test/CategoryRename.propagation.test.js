const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Category rename propagation (#536)", () => {
  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rename-prop"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  it("renameCategory moves transactions and forecasts to the new name", async () => {
    const { categoryService } = services;
    await categoryService.createCategory("OldCat", null, 0);
    const cats = await categoryService.getAllCategories();
    const cat = cats.find((c) => c.name === "OldCat");

    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?,(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1),?,?,?)",
      ["2026-01-01", "Cash", "tx", -5, "OldCat"],
    );
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency) VALUES (?,?,?)",
      ["OldCat", 10, "monthly"],
    );

    const result = await categoryService.renameCategory(cat.id, "NewCat");
    expect(result.success).to.equal(true);

    const txRows = await dbManager.allAsync(
      "SELECT category FROM transactions",
    );
    expect(txRows.map((r) => r.category)).to.deep.equal(["NewCat"]);

    const fcRows = await dbManager.allAsync(
      "SELECT category FROM forecasts",
    );
    expect(fcRows.map((r) => r.category)).to.deep.equal(["NewCat"]);
  });

  it("updateCategory (PUT path) moves transactions and forecasts to the new name", async () => {
    const { categoryService } = services;
    await categoryService.createCategory("OldCat2", null, 0);
    const cats = await categoryService.getAllCategories();
    const cat = cats.find((c) => c.name === "OldCat2");

    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?,(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1),?,?,?)",
      ["2026-01-01", "Cash", "tx", -5, "OldCat2"],
    );
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency) VALUES (?,?,?)",
      ["OldCat2", 10, "monthly"],
    );

    const result = await categoryService.updateCategory(cat.id, "NewCat2", null, 0);
    expect(result.success).to.equal(true);

    const txRows = await dbManager.allAsync("SELECT category FROM transactions");
    expect(txRows.map((r) => r.category)).to.deep.equal(["NewCat2"]);
    const fcRows = await dbManager.allAsync("SELECT category FROM forecasts");
    expect(fcRows.map((r) => r.category)).to.deep.equal(["NewCat2"]);
  });

  it("rolls the rename back when the category update fails", async () => {
    const { categoryService } = services;
    await categoryService.createCategory("OldCat3", null, 0);
    const cats = await categoryService.getAllCategories();
    const cat = cats.find((c) => c.name === "OldCat3");

    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?,(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1),?,?,?)",
      ["2026-01-01", "Cash", "tx", -5, "OldCat3"],
    );

    await dbManager.runAsync(
      "CREATE TRIGGER fail_category_rename BEFORE UPDATE ON categories BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );

    const result = await categoryService.renameCategory(cat.id, "NewCat3");
    expect(result.success).to.equal(false);

    const txRows = await dbManager.allAsync("SELECT category FROM transactions");
    expect(txRows.map((r) => r.category)).to.deep.equal(["OldCat3"]);
    const catRows = await dbManager.allAsync(
      "SELECT name FROM categories WHERE id = ?",
      [cat.id],
    );
    expect(catRows[0].name).to.equal("OldCat3");
  });
  async function seedNoteConflict(oldName, newName) {
    const { categoryService } = services;
    await categoryService.createCategory(oldName, null, 0);
    const cats = await categoryService.getAllCategories();
    const cat = cats.find((c) => c.name === oldName);
    const insertNote =
      "INSERT INTO category_reconciliation_notes (month, category, notes) VALUES (?,?,?)";
    await dbManager.runAsync(insertNote, ["2026-01", newName, "left over"]);
    await dbManager.runAsync(insertNote, ["2026-01", oldName, "current"]);
    await dbManager.runAsync(insertNote, ["2026-02", oldName, "february"]);
    return cat;
  }

  async function notesByMonth() {
    return dbManager.allAsync(
      "SELECT month, category, notes FROM category_reconciliation_notes ORDER BY month",
    );
  }

  it("renameCategory merges note text when the new name already has a note that month (#580)", async () => {
    const cat = await seedNoteConflict("OldCat4", "NewCat4");

    const result = await services.categoryService.renameCategory(cat.id, "NewCat4");

    expect(result.success).to.equal(true);
    expect(await notesByMonth()).to.deep.equal([
      { month: "2026-01", category: "NewCat4", notes: "left over\n\ncurrent" },
      { month: "2026-02", category: "NewCat4", notes: "february" },
    ]);
  });

  it("updateCategory merges note text when the new name already has a note that month (#580)", async () => {
    const cat = await seedNoteConflict("OldCat5", "NewCat5");

    const result = await services.categoryService.updateCategory(cat.id, "NewCat5", null, 0);

    expect(result.success).to.equal(true);
    expect(await notesByMonth()).to.deep.equal([
      { month: "2026-01", category: "NewCat5", notes: "left over\n\ncurrent" },
      { month: "2026-02", category: "NewCat5", notes: "february" },
    ]);
  });
});