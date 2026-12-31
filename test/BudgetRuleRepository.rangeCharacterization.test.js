// Pins the per-bucket actuals of several months before the ratio reads them in one range query (#1711).
const { expect } = require("chai");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { createTestServices, getTestDatabasePath } = require("./helpers/testDatabase");

describe("Ratio actuals over a month range (#1711)", () => {
  let dbManager;
  let repository;
  let queries;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("ratio-range"));
    await dbManager.waitUntilReady();
    repository = new BudgetRuleRepository(dbManager);
    for (const table of ["transactions", "transfers", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const ruleId = await repository.createBudgetRule("50/30/20", "");
    const needs = await repository.createRuleCategory(ruleId, "Needs", 50, 0);
    const wants = await repository.createRuleCategory(ruleId, "Wants", 30, 1);
    const savings = await repository.createRuleCategory(ruleId, "Savings", 20, 2);
    const ignore = await repository.createRuleCategory(ruleId, "Ignore", 0, 3);
    await repository.setActiveBudgetRule(ruleId);

    await dbManager.runAsync(
      `INSERT INTO accounts (id, name, account_type, default_rule_category_id) VALUES
        (1, 'Checking', 'cash', NULL), (2, 'Visa', 'credit', NULL), (3, 'Brokerage', 'investment', ?)`,
      [savings],
    );
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
        (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Rent', NULL), (4, 'Food', NULL),
        (5, 'Dining', 4), (6, 'Groceries', 4), (7, 'Misc', NULL), (8, 'Fees', NULL)`);
    await dbManager.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (3, ?), (4, ?), (6, ?), (8, ?)`,
      [needs, wants, needs, ignore],
    );
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (1, 1, 3)");
    const rows = [
      // April: plain month
      ["2025-04-01", "Checking", 3000, "Salary", null, null],
      ["2025-04-03", "Checking", -1200, "Rent", null, null],
      ["2025-04-09", "Visa", -80, "Dining", null, null],
      ["2025-04-12", "Visa", -150, "Groceries", null, null],
      ["2025-04-20", "Checking", -40, "Misc", null, null],
      ["2025-04-25", "Checking", -25, "Fees", null, null],
      // May: refunds, an override, uncategorized rows with and without a category row, a transfer
      ["2025-05-01", "checking ", 3000, "Salary", null, null],
      ["2025-05-02", "Checking", 200, "Uncategorized", null, null],
      ["2025-05-03", "Checking", -1200, "Rent", null, null],
      ["2025-05-10", "Visa", -60, "Dining", null, null],
      ["2025-05-11", "Visa", 90, "Dining", null, null],
      ["2025-05-13", "Visa", -100, "Groceries", null, null],
      ["2025-05-14", "Visa", 30, "Groceries", null, null],
      ["2025-05-15", "Visa", -45, "Dining", needs, null],
      ["2025-05-18", "Checking", -35, "Uncategorized", null, null],
      ["2025-05-19", "Checking", -12, "", null, null],
      ["2025-05-21", "Checking", -18, "Misc", null, null],
      ["2025-05-28", "Checking", -500, "Misc", null, 1],
      ["2025-05-28", "Brokerage", 500, "Misc", null, 1],
      // June: account default bucket, Ignore, credit-only spend
      ["2025-06-01", "Checking", 3100, "Salary", null, null],
      ["2025-06-04", "Checking", -1250, "Rent", null, null],
      ["2025-06-05", "Brokerage", -300, "Misc", null, null],
      ["2025-06-06", "Visa", -70, "Dining", null, null],
      ["2025-06-07", "Visa", -15, "Fees", null, null],
      ["2025-06-30", "Visa", -20, "Groceries", null, null],
      // Outside the range on both sides
      ["2025-03-31", "Checking", -999, "Rent", null, null],
      ["2025-07-01", "Checking", -999, "Rent", null, null],
    ];
    for (const [date, account, amount, category, override, transfer] of rows) {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category, rule_category_override_id, transfer_id)
         VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'x', ?, ?, ?, ?)`,
        [date, account, amount, category, override, transfer],
      );
    }
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(() => {
    queries = 0;
    const original = dbManager.allAsync.bind(dbManager);
    dbManager.allAsync = (sql, params) => {
      queries += 1;
      return original(sql, params);
    };
    dbManager.restoreAllAsync = () => (dbManager.allAsync = original);
  });

  afterEach(() => dbManager.restoreAllAsync());

  const summary = (breakdown) =>
    breakdown && {
      month: breakdown.month,
      income: breakdown.income,
      buckets: Object.fromEntries(breakdown.rule_categories.map((c) => [c.rule_category_name, c.actual_amount])),
      uncategorized: breakdown.uncategorized_amount,
      unassigned: breakdown.unassigned_amount,
      noCategory: breakdown.no_category_amount,
    };

  // Recorded from the per-bucket queries before #1711; any change here is a behaviour change.
  const EXPECTED = {
    all: [
      { month: "2025-04", income: 3000, buckets: { Needs: 1350, Wants: 120, Savings: 1570 }, uncategorized: 40, unassigned: 1570, noCategory: 0 },
      { month: "2025-05", income: 3200, buckets: { Needs: 1315, Wants: 18, Savings: 1838 }, uncategorized: 18, unassigned: 1838, noCategory: 47 },
      { month: "2025-06", income: 3100, buckets: { Needs: 1270, Wants: 70, Savings: 1760 }, uncategorized: 0, unassigned: 1460, noCategory: 0 },
    ],
    cash: [
      { month: "2025-04", income: 3000, buckets: { Needs: 1200, Wants: 40, Savings: 1800 }, uncategorized: 40, unassigned: 1800, noCategory: 0 },
      { month: "2025-05", income: 3200, buckets: { Needs: 1200, Wants: 18, Savings: 1953 }, uncategorized: 18, unassigned: 1953, noCategory: 47 },
      { month: "2025-06", income: 3100, buckets: { Needs: 1250, Wants: 0, Savings: 1850 }, uncategorized: 0, unassigned: 1850, noCategory: 0 },
    ],
  };

  it("matches the month-by-month amounts for every account type", async () => {
    const { breakdowns } = await repository.getHistoricalRuleBreakdown("2025-04", "2025-06");
    expect(breakdowns.map(summary)).to.deep.equal(EXPECTED.all);
  });

  it("reads a range in as many queries as one month", async () => {
    await repository.getHistoricalRuleBreakdown("2025-05", "2025-05");
    const oneMonth = queries;
    queries = 0;
    await repository.getHistoricalRuleBreakdown("2025-01", "2025-06");
    expect(queries).to.equal(oneMonth);
  });

  it("a month that fails to load fails the whole read", async () => {
    const original = repository.loadPlanAmounts;
    repository.loadPlanAmounts = async () => {
      throw new Error("broken plan row");
    };
    try {
      let caught = null;
      try {
        await repository.getRuleBreakdownsForMonths(["2025-05", "2999-01"]);
      } catch (error) {
        caught = error;
      }
      expect(caught).to.be.instanceOf(Error).with.property("message", "broken plan row");
    } finally {
      repository.loadPlanAmounts = original;
    }
  });

  it("matches them for cash accounts only", async () => {
    const { breakdowns } = await repository.getHistoricalRuleBreakdown("2025-04", "2025-06", ["cash"]);
    expect(breakdowns.map(summary)).to.deep.equal(EXPECTED.cash);
  });

  it("getRatioForMonths keeps its totals and reads the months in one pass", async () => {
    const service = createTestServices(dbManager).budgetRuleService;
    await service.getRatioForMonths(["2025-05"]);
    const oneMonth = queries;
    queries = 0;
    const ratio = await service.getRatioForMonths(["2025-04", "2025-05", "2025-06", "2025-12"]);
    expect(queries).to.equal(oneMonth);
    expect(ratio).to.deep.equal({
      months: ["2025-04", "2025-05", "2025-06", "2025-12"],
      monthlyIncome: 2325,
      uncategorizedAmount: 14.5,
      spent: 1122.5,
      buckets: [
        { name: "Needs", amount: 983.75, percentage: 42.26, targetPercentage: 50, colorCode: null },
        { name: "Wants", amount: 52, percentage: 2.23, targetPercentage: 30, colorCode: null },
        { name: "Savings", amount: 1292, percentage: 55.51, targetPercentage: 20, colorCode: null },
      ],
    });
  });
});
