const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Import assigns default 50/30/20 buckets to new categories (#272)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  const csv = `Date,Description,Amount,Account,Category
2024-01-05,"Supermarket",-120.00,Checking,Groceries
2024-01-06,"Bistro",-45.00,Checking,Restaurants
2024-01-07,"401k",-200.00,Checking,Retirement Contributions
2024-01-08,"Big box store",-80.00,Checking,General Merchandise
2024-01-15,"Employer",3000.00,Checking,Paychecks/Salary`;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("import-category-buckets"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync(
      "DELETE FROM categories WHERE name NOT IN ('Income', 'Expense')",
    );
    await dbManager.runAsync("DELETE FROM effective_category_mappings");
  });

  async function mappedBucket(categoryName) {
    const rows = await dbManager.allAsync(
      `SELECT rc.name FROM category_rule_mappings crm
       JOIN categories c ON c.id = crm.category_id
       JOIN rule_categories rc ON rc.id = crm.rule_category_id
       WHERE c.name = ?`,
      [categoryName],
    );
    return rows.length ? rows[0].name : null;
  }

  it("returns new categories with their bucket on the import result", async () => {
    const result = await services.transactionService.importTransactions(csv);

    expect(result.success).to.be.true;
    const byName = Object.fromEntries(
      result.newCategories.map((c) => [c.name, c]),
    );
    expect(Object.keys(byName)).to.have.members([
      "Groceries",
      "Restaurants",
      "Retirement Contributions",
      "General Merchandise",
      "Paychecks/Salary",
    ]);
    expect(byName["Groceries"]).to.include({ bucket: "Needs", isIncome: false });
    expect(byName["Restaurants"]).to.include({ bucket: "Wants", isIncome: false });
    expect(byName["Retirement Contributions"]).to.include({
      bucket: "Savings",
      isIncome: false,
    });
    // No default matched, so it falls back to Wants and is marked assumed (#758).
    expect(byName["General Merchandise"]).to.include({
      bucket: "Wants",
      isIncome: false,
      assumed: true,
    });
    expect(byName["Paychecks/Salary"]).to.include({ bucket: null, isIncome: true });
    expect(byName["Groceries"]).to.include({ assumed: true });
    expect(byName["Groceries"].id).to.be.a("number");
    expect(byName["Groceries"].ruleCategoryId).to.be.a("number");
    expect(byName["General Merchandise"].ruleCategoryId).to.be.a("number");
  });

  it("persists mappings for known names and sends unknown spend to the Wants fallback", async () => {
    await services.transactionService.importTransactions(csv);

    expect(await mappedBucket("Groceries")).to.equal("Needs");
    expect(await mappedBucket("Restaurants")).to.equal("Wants");
    expect(await mappedBucket("Retirement Contributions")).to.equal("Savings");
    expect(await mappedBucket("General Merchandise")).to.equal("Wants");
    expect(await mappedBucket("Paychecks/Salary")).to.be.null;
  });

  it("ratio breakdown counts new-category spend in its bucket and fallback spend as uncategorized", async () => {
    await services.transactionService.importTransactions(csv);

    const breakdown =
      await services.budgetRuleRepo.getMonthlyRuleBreakdown("2024-01");
    const needs = breakdown.rule_categories.find(
      (c) => c.rule_category_name === "Needs",
    );

    expect(needs.actual_amount).to.equal(120);
    expect(breakdown.uncategorized_amount).to.equal(0);
  });

  it("matches default names case-insensitively", async () => {
    const result = await services.transactionService.importTransactions(
      `Date,Description,Amount,Account,Category
2024-02-01,"Supermarket",-10.00,Checking,groceries`,
    );

    expect(result.newCategories).to.deep.include.members([
      {
        id: result.newCategories[0].id,
        name: "groceries",
        isIncome: false,
        bucket: "Needs",
        ruleCategoryId: result.newCategories[0].ruleCategoryId,
        assumed: true,
      },
    ]);
  });

  it("leaves a category unassigned when the active rule has no bucket of that name", async () => {
    await dbManager.runAsync(
      `UPDATE rule_categories SET name = 'Essentials' WHERE name = 'Needs'
       AND budget_rule_id = (SELECT id FROM budget_rules WHERE is_active = 1)`,
    );
    try {
      const result = await services.transactionService.importTransactions(csv);
      const groceries = result.newCategories.find((c) => c.name === "Groceries");

      expect(groceries.bucket).to.be.null;
      expect(await mappedBucket("Groceries")).to.be.null;
    } finally {
      await dbManager.runAsync(
        `UPDATE rule_categories SET name = 'Needs' WHERE name = 'Essentials'`,
      );
    }
  });

  it("maps into the same rule getActiveBudgetRule returns when several are flagged active", async () => {
    await dbManager.runAsync(
      `INSERT INTO budget_rules (name, is_active) VALUES ('Second rule', true)`,
    );
    await dbManager.runAsync(
      `INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order)
       SELECT id, 'Needs', 60, 0 FROM budget_rules WHERE name = 'Second rule'`,
    );
    try {
      const active = await services.budgetRuleRepo.getActiveBudgetRule();
      const result = await services.transactionService.importTransactions(csv);
      const groceries = result.newCategories.find((c) => c.name === "Groceries");
      const activeNeeds = active.categories.find((c) => c.name === "Needs");

      expect(groceries.ruleCategoryId).to.equal(activeNeeds.id);
    } finally {
      await dbManager.runAsync(
        `DELETE FROM rule_categories WHERE budget_rule_id = (SELECT id FROM budget_rules WHERE name = 'Second rule')`,
      );
      await dbManager.runAsync(`DELETE FROM budget_rules WHERE name = 'Second rule'`);
    }
  });

  it("replaces a stale mapping left on a reused category id", async () => {
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id)
       SELECT (SELECT MAX(id) + 1 FROM categories), rc.id
       FROM rule_categories rc JOIN budget_rules br ON br.id = rc.budget_rule_id
       WHERE br.is_active = true AND rc.name = 'Wants'`,
    );

    await services.transactionService.importTransactions(
      `Date,Description,Amount,Account,Category
2024-04-01,"Supermarket",-10.00,Checking,Groceries`,
    );

    const rows = await dbManager.allAsync(
      `SELECT crm.id FROM category_rule_mappings crm
       JOIN categories c ON c.id = crm.category_id WHERE c.name = 'Groceries'`,
    );
    expect(rows).to.have.length(1);
    expect(await mappedBucket("Groceries")).to.equal("Needs");
  });

  it("clears a stale mapping on a reused id even when the new category gets no bucket", async () => {
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id)
       SELECT (SELECT MAX(id) + 1 FROM categories), rc.id
       FROM rule_categories rc JOIN budget_rules br ON br.id = rc.budget_rule_id
       WHERE br.is_active = true AND rc.name = 'Wants'`,
    );

    const result = await services.transactionService.importTransactions(
      `Date,Description,Amount,Account,Category
2024-04-01,"Mystery",-10.00,Checking,Zzz Unknown Spend`,
    );

    expect(result.newCategories.find((c) => c.name === "Zzz Unknown Spend").bucket).to.equal("Wants");
    expect(await mappedBucket("Zzz Unknown Spend")).to.equal("Wants");
  });

  it("still reports created categories as unassigned when bucket mapping fails", async () => {
    await dbManager.runAsync(
      "ALTER TABLE rule_categories RENAME TO rule_categories_off",
    );
    try {
      const result = await services.transactionService.importTransactions(csv);

      expect(result.success).to.be.true;
      expect(result.message).to.match(/Added \d+ new categor/);
      expect(result.newCategories).to.have.length(5);
      expect(result.newCategories.every((c) => c.bucket === null)).to.be.true;
    } finally {
      await dbManager.runAsync(
        "ALTER TABLE rule_categories_off RENAME TO rule_categories",
      );
    }
  });

  it("does not list or remap categories that already existed", async () => {
    await services.transactionService.importTransactions(csv);
    const result = await services.transactionService.importTransactions(
      `Date,Description,Amount,Account,Category
2024-03-01,"Supermarket again",-15.00,Checking,Groceries`,
    );

    expect(result.newCategories).to.deep.equal([]);
  });
});
