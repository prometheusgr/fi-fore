const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const MONTH = "2026-09";
const DEPOSITS = 3100.98 + 3200.77 + 12000.92;

const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

describe("Every page counts uncategorized deposits as income, like the reconciliation Income card (#1501)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("uncategorized-income-everywhere"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    for (const table of ["reconciliation_matches", "transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const ruleService = services.budgetRuleService;
    await ruleService
      .createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ])
      .then((id) => ruleService.setActiveBudgetRule(id));
    const rule = await ruleService.getActiveBudgetRule();
    const needs = rule.categories.find((c) => c.name === "Needs").id;
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Groceries', NULL)
    `);
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (3, ${needs})`);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
      (1, '${MONTH}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 3100.98, 'Uncategorized'),
      (2, '${MONTH}-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 3200.77, 'uncategorized'),
      (3, '${MONTH}-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit', 12000.92, NULL),
      (4, '${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Side gig', 300, 'Salary'),
      (5, '${MONTH}-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Market', -250, 'Groceries'),
      (6, '${MONTH}-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Market refund', 30, 'Groceries'),
      (7, '${MONTH}-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Card')) ORDER BY name = 'Card' DESC, id LIMIT 1), 'Mystery charge', -40, 'Uncategorized')
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const reconcile = () => services.reconciliationService.getMonthlyReconciliation(MONTH);

  it("keeps uncategorized deposits out of the spending Categories table", async () => {
    const reconciliation = await reconcile();
    const spend = await services.reconciliationService.getCategoryReconciliation(MONTH, undefined, reconciliation);

    expect(sum(spend, "actual_total")).to.be.closeTo(reconciliation.summary.total_actual_expenses, 0.001);
    expect(sum(spend, "actual_total")).to.be.closeTo(-260, 0.001);
  });

  it("lists uncategorized deposits in the Days income table, so it adds up to the Income card", async () => {
    const reconciliation = await reconcile();
    const income = await services.reconciliationService.getIncomeCategoryReconciliation(MONTH, undefined, reconciliation);

    expect(sum(income, "actual_total")).to.be.closeTo(reconciliation.summary.total_actual_income, 0.001);
    expect(sum(income, "actual_total")).to.be.closeTo(300 + DEPOSITS, 0.001);
  });

  it("counts them in the Mix income, as the Income card does", async () => {
    const { actual } = await services.budgetRuleService.getMonthMix(MONTH);

    expect(actual.averageIncome).to.be.closeTo(300 + DEPOSITS, 0.001);
  });

  it("keeps them out of the Mix's no-category spending, which holds only untagged charges", async () => {
    const { actual } = await services.budgetRuleService.getMonthMix(MONTH);

    expect(actual.uncategorizedAmount).to.be.closeTo(40, 0.001);
  });

  it("still nets a refund tagged to an expense category in that category's bucket (#1502)", async () => {
    const { actual } = await services.budgetRuleService.getMonthMix(MONTH, undefined, [], { breakdowns: true });

    const needs = actual.breakdown.buckets.find((b) => b.bucket === "Needs");
    expect(needs.amount).to.be.closeTo(220, 0.001);
  });

  it("plans an uncategorized positive forecast as income in the Mix plan, like the Income card", async () => {
    await dbManager.runAsync(`INSERT INTO forecasts (id, category, amount, frequency, target_month) VALUES (1, 'Uncategorized', 5000, 'once', '${MONTH}')`);
    try {
      const [{ plan }, { summary }] = await Promise.all([services.budgetRuleService.getMonthMix(MONTH), reconcile()]);

      expect(plan.averageIncome).to.be.closeTo(summary.total_forecasted_income, 0.001);
      expect(plan.averageIncome).to.be.closeTo(5000, 0.001);
    } finally {
      await dbManager.runAsync("DELETE FROM forecasts");
    }
  });
});
