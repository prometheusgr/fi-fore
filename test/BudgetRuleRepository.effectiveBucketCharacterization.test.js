const { expect } = require("chai");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  calculateUncategorizedAmount,
  calculateCategorizedAmount,
} = require("../dist/repositories/UncategorizedTransactionUtils");

// #911: pins the ratio, the plan and the uncategorized/categorized amounts so swapping the hand-written
// bucket-resolving SQL for the shared EFFECTIVE_BUCKET_CTES provably changes no number.
describe("Effective bucket resolution in the ratio, plan and uncategorized amounts (#911)", () => {
  const month = "2025-06";
  let repository;
  let dbManager;
  let buckets;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(`test/data/test-bucket-characterization-${Date.now()}.sqlite`);
    repository = new BudgetRuleRepository(dbManager);
    await dbManager.waitUntilReady();

    for (const table of [
      "forecasts", "transactions", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts",
    ]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const ruleId = await repository.createBudgetRule("50/30/20", "");
    await repository.createRuleCategory(ruleId, "Needs", 50, 0);
    await repository.createRuleCategory(ruleId, "Wants", 30, 1);
    await repository.createRuleCategory(ruleId, "Savings", 20, 2);
    await repository.setActiveBudgetRule(ruleId);
    const rule = await repository.getBudgetRuleById(ruleId);
    buckets = Object.fromEntries(rule.categories.map((c) => [c.name, c.id]));

    // own: Rent, Utilities | inherited: Games | grandparent-inherited: Console | own beats parent: Gas
    // mixed parent: Food (Groceries Needs, Dining Wants) | unmapped: Food itself, Misc
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Rent', NULL), (2, 'Fun', NULL), (3, 'Games', 2), (4, 'Console', 3),
      (5, 'Utilities', NULL), (6, 'Gas', 5), (7, 'Food', NULL), (8, 'Groceries', 7),
      (9, 'Dining', 7), (10, 'Misc', NULL)
    `);
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (1, ${buckets.Needs}), (2, ${buckets.Wants}), (5, ${buckets.Needs}),
      (6, ${buckets.Wants}), (8, ${buckets.Needs}), (9, ${buckets.Wants})
    `);
    const spend = { Rent: 1000, Games: 50, Console: 20, Utilities: 15, Gas: 30, Groceries: 200, Dining: 75, Food: 10, Misc: 5 };
    for (const [category, amount] of Object.entries(spend)) {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category, original_category, category_source)
         VALUES ('2025-06-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?, ?, 'bank')`,
        [-amount, category, category],
      );
      await dbManager.runAsync(
        `INSERT INTO forecasts (category, amount, frequency, target_month, account_type)
         VALUES (?, ?, 'monthly', '2025-01', 'cash')`,
        [category, -amount],
      );
    }
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const bucketAmounts = async (source) => {
    const result = await repository.getMonthlyRuleBreakdown(month, undefined, source);
    return Object.fromEntries(result.rule_categories.map((c) => [c.rule_category_name, c.actual_amount]));
  };

  it("actuals: own, inherited, grandparent and mixed-parent rows land in their buckets", async () => {
    const amounts = await bucketAmounts("actual");
    expect(amounts.Needs).to.equal(1215);
    expect(amounts.Wants).to.equal(175 + 15);
  });

  it("plan: the same hierarchy resolves to the same buckets, unmapped rows counted in Wants (#2569)", async () => {
    const amounts = await bucketAmounts("forecast");
    expect(amounts.Needs).to.equal(1215);
    expect(amounts.Wants).to.equal(175 + 15);
  });

  it("uncategorized amount is the unmapped spend", async () => {
    expect(await calculateUncategorizedAmount(dbManager, month)).to.equal(15);
  });

  it("categorized amount is the mapped spend", async () => {
    expect(await calculateCategorizedAmount(dbManager, month)).to.equal(1390);
  });
});
