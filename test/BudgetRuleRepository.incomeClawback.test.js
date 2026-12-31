const { expect } = require("chai");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("Ratio bucket spend and its flagged-gap parts split income one way (#1591)", () => {
  let repository;
  let dbManager;
  let needsId;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("ratio-income-clawback"));
    repository = new BudgetRuleRepository(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of ["transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    await dbManager.runAsync("DELETE FROM categories");
    await dbManager.runAsync("DELETE FROM accounts");
    const ruleId = await repository.createBudgetRule("50/30/20", "");
    await repository.createRuleCategory(ruleId, "Needs", 50, 0);
    await repository.createRuleCategory(ruleId, "Wants", 30, 1);
    await repository.createRuleCategory(ruleId, "Savings", 20, 2);
    await repository.setActiveBudgetRule(ruleId);
    const rule = await repository.getBudgetRuleById(ruleId);
    needsId = rule.categories.find((c) => c.name === "Needs").id;
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (8, 'Rent', NULL)
    `);
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (1, ${needsId}), (8, ${needsId})
    `);
  });

  const breakdown = (source) => repository.getMonthlyRuleBreakdown(MONTH, undefined, source);
  const actualOf = (result, ruleCategoryId) =>
    result.rule_categories.find((c) => c.rule_category_id === ruleCategoryId).actual_amount;

  it("leaves a clawback in a mapped Income category out of the bucket, as the gap parts do", async () => {
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${MONTH}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 3000, 'Income'),
      ('${MONTH}-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Clawback', -300, 'Income'),
      ('${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Landlord', -1000, 'Rent')
    `);
    const result = await breakdown("actual");
    const parts = (await repository.getActualCategorySpend(MONTH)).filter((p) => p.ruleCategoryId === needsId);
    expect(result.income).to.equal(2700);
    expect(actualOf(result, needsId)).to.equal(1000);
    expect(parts.reduce((sum, p) => sum + p.amount, 0)).to.equal(1000);
  });
});
