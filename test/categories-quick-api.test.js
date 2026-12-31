const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("POST /api/categories/quick - Quick Category Creation", () => {
  let dbManager;
  let categoryService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("categories-quick")
    );
    await dbManager.waitUntilReady();
    const services = createTestServices(dbManager);
    categoryService = services.categoryService;
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  it("should create a top-level category successfully", async () => {
    const result = await categoryService.createCategory("Subscriptions");

    expect(result.success).to.be.true;
    expect(result.categoryId).to.be.a("number");

    // Verify it exists in the tree
    const tree = await categoryService.getCategoryTree();
    const found = tree.find((c) => c.name === "Subscriptions");
    expect(found).to.exist;
  });

  it("should create a subcategory under a parent", async () => {
    // Get Expense category id
    const categories = await categoryService.getAllCategories();
    const expense = categories.find((c) => c.name === "Expense");

    const result = await categoryService.createCategory(
      "Pet Supplies",
      expense.id
    );

    expect(result.success).to.be.true;
    expect(result.categoryId).to.be.a("number");

    // Verify it appears in tree under Expense
    const tree = await categoryService.getCategoryTree();
    const expenseNode = tree.find((c) => c.name === "Expense");
    expect(expenseNode.children).to.be.an("array");
    const petSupplies = expenseNode.children.find((c) => c.name === "Pet Supplies");
    expect(petSupplies).to.exist;
  });

  it("should return error for duplicate category name", async () => {
    // Create first
    await categoryService.createCategory("Zzz Utility Bills");
    // Try duplicate
    const result = await categoryService.createCategory("Zzz Utility Bills");

    expect(result.success).to.be.false;
    expect(result.message).to.include("already exists");
  });

  it("should return error for empty name", async () => {
    const result = await categoryService.createCategory("");

    expect(result.success).to.be.false;
    expect(result.message).to.include("empty");
  });

  it("should return the updated category tree after creation", async () => {
    const result = await categoryService.createCategory("Zzz Amusements");
    expect(result.success).to.be.true;

    const tree = await categoryService.getCategoryTree();
    expect(tree).to.be.an("array");
    // Tree should contain the new category
    const allNames = [];
    const collectNames = (cats) => {
      for (const c of cats) {
        allNames.push(c.name);
        if (c.children) collectNames(c.children);
      }
    };
    collectNames(tree);
    expect(allNames).to.include("Zzz Amusements");
  });
});
