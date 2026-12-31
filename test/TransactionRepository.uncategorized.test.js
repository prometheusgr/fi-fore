const { expect } = require("chai");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Uncategorized means no category, not no bucket (#893)", () => {
  let dbManager;
  let repository;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("uncategorized-no-category"));
    await dbManager.waitUntilReady();
    repository = new TransactionRepository(dbManager);
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM effective_category_mappings");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts");
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("DELETE FROM rule_categories");
    await dbManager.runAsync("DELETE FROM budget_rules");
    await dbManager.runAsync(`INSERT INTO budget_rules (id, name, description, is_active) VALUES (1, 'R', 'R', 1)`);
    await dbManager.runAsync(`INSERT INTO rule_categories (id, budget_rule_id, name, percentage, display_order) VALUES (1, 1, 'Needs', 50, 0)`);
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Restaurants', NULL), (2, 'Groceries', NULL), (3, 'Income', NULL), (4, 'Salary', 3)
    `);
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, 1)`);
    await dbManager.runAsync(
      `INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id) VALUES (2, 1)`,
    );
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type, default_rule_category_id) VALUES
      (1, 'Checking', 'cash', NULL), (2, 'Defaulted', 'cash', 1)
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'empty', -10, NULL),
      ('2026-10-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'named uncategorized', -10, 'Uncategorized'),
      ('2026-10-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'unmapped category', -10, 'Restaurants'),
      ('2026-10-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'mapped category', -10, 'Groceries'),
      ('2026-10-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'income', 100, 'Salary'),
      ('2026-10-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Defaulted')) ORDER BY name = 'Defaulted' DESC, id LIMIT 1), 'default bucket no category', -10, NULL)
    `);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const listed = ["empty", "named uncategorized", "default bucket no category"];

  it("lists only rows with an empty category or Uncategorized under the budget rule filter", async () => {
    const rows = await repository.getAllTransactions({ filters: { ruleCategory: "__uncategorized__" } });
    expect(rows.map((t) => t.description).sort()).to.deep.equal([...listed].sort());
  });

  it("lists the same rows under the category filter", async () => {
    const rows = await repository.getAllTransactions({ filters: { category: "__no_category__" } });
    expect(rows.map((t) => t.description).sort()).to.deep.equal([...listed].sort());
  });

  it("counts, summarizes and lists merchants over the same rows", async () => {
    expect(await repository.countUncategorized()).to.equal(3);
    expect((await repository.summarizeRowsAfter(0)).uncategorized).to.equal(3);
    expect((await repository.listUncategorizedCharges()).map((c) => c.description).sort()).to.deep.equal([...listed].sort());
  });

  it("counts within a date range, as the merchant list it links to lists (#2425)", async () => {
    expect(await repository.countUncategorized("2026-10-02", "2026-10-06")).to.equal(2);
    expect(await repository.countUncategorized("2026-11-01", "2026-11-30")).to.equal(0);
  });

  it("leaves paired transfer legs out of every uncategorized view (#2460)", async () => {
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (7, 1, 2)");
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category, transfer_id) VALUES
      ('2026-10-07', 1, 'Card Payment', -50, NULL, 7),
      ('2026-10-07', 2, 'Card Payment', 50, NULL, 7)
    `);
    expect(await repository.countUncategorized()).to.equal(3);
    expect((await repository.summarizeRowsAfter(0)).uncategorized).to.equal(3);
    expect((await repository.listUncategorizedCharges()).map((c) => c.description).sort()).to.deep.equal([...listed].sort());
    const rows = await repository.getAllTransactions({ filters: { ruleCategory: "__uncategorized__" } });
    expect(rows.map((t) => t.description)).to.not.include("Card Payment");
  });
});
