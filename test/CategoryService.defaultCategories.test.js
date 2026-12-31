const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("CategoryService - Default Categories", () => {
  let dbManager;
  let categoryService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-defaults")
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

  it("should create Income and Expense categories on first access", async () => {
    const categories = await categoryService.getAllCategories();

    // Should have at least Income and Expense
    const incomeCategory = categories.find((c) => c.name === "Income");
    const expenseCategory = categories.find((c) => c.name === "Expense");

    expect(incomeCategory).to.exist;
    expect(expenseCategory).to.exist;
    expect(incomeCategory.sort_order).to.equal(-100);
    expect(expenseCategory.sort_order).to.equal(100);
  });

  it("should not allow deletion of Income category", async () => {
    const categories = await categoryService.getAllCategories();
    const incomeCategory = categories.find((c) => c.name === "Income");

    const result = await categoryService.deleteCategory(incomeCategory.id);

    expect(result.success).to.be.false;
    expect(result.message).to.include("required default category");
  });

  it("should not allow deletion of Expense category", async () => {
    const categories = await categoryService.getAllCategories();
    const expenseCategory = categories.find((c) => c.name === "Expense");

    const result = await categoryService.deleteCategory(expenseCategory.id);

    expect(result.success).to.be.false;
    expect(result.message).to.include("required default category");
  });

  it("should not allow renaming of Income category", async () => {
    const categories = await categoryService.getAllCategories();
    const incomeCategory = categories.find((c) => c.name === "Income");

    const result = await categoryService.renameCategory(
      incomeCategory.id,
      "Revenue"
    );

    expect(result.success).to.be.false;
    expect(result.message).to.include("required default category");
  });

  it("should not allow renaming of Expense category", async () => {
    const categories = await categoryService.getAllCategories();
    const expenseCategory = categories.find((c) => c.name === "Expense");

    const result = await categoryService.renameCategory(
      expenseCategory.id,
      "Spending"
    );

    expect(result.success).to.be.false;
    expect(result.message).to.include("required default category");
  });

  it("should recreate default categories if manually deleted", async () => {
    // Manually delete Income from the database
    await dbManager.runAsync("DELETE FROM categories WHERE name = 'Income'");

    // Verify it's gone
    let categories = await dbManager.allAsync(
      "SELECT * FROM categories WHERE name = 'Income'"
    );
    expect(categories).to.have.length(0);

    // Call getAllCategories which should recreate it
    const allCategories = await categoryService.getAllCategories();
    const incomeCategory = allCategories.find((c) => c.name === "Income");

    expect(incomeCategory).to.exist;
    expect(incomeCategory.sort_order).to.equal(-100);
  });

  it("should allow creating subcategories under Income", async () => {
    const categories = await categoryService.getAllCategories();
    const incomeCategory = categories.find((c) => c.name === "Income");

    const result = await categoryService.createCategory(
      "Salary",
      incomeCategory.id,
      -90
    );

    expect(result.success).to.be.true;
    expect(result.categoryId).to.exist;

    // Verify the hierarchy
    const allCategories = await categoryService.getAllCategories();
    const salaryCategory = allCategories.find((c) => c.name === "Salary");

    expect(salaryCategory).to.exist;
    expect(salaryCategory.parent_id).to.equal(incomeCategory.id);
    expect(salaryCategory.path).to.equal("Income > Salary");
  });

  it("should allow creating subcategories under Expense", async () => {
    const categories = await categoryService.getAllCategories();
    const expenseCategory = categories.find((c) => c.name === "Expense");

    const result = await categoryService.createCategory(
      "Pet Supplies",
      expenseCategory.id,
      110
    );

    expect(result.success).to.be.true;

    // Verify the hierarchy
    const allCategories = await categoryService.getAllCategories();
    const petSupplies = allCategories.find((c) => c.name === "Pet Supplies");

    expect(petSupplies).to.exist;
    expect(petSupplies.parent_id).to.equal(expenseCategory.id);
    expect(petSupplies.path).to.equal("Expense > Pet Supplies");
  });
});
