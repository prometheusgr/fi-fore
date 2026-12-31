// A plan item whose category has no bucket counts as Wants everywhere, unless it sits on an investment account (#2569).

const { expect } = require("chai");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { lineKind, addAmount, emptyTotals } = require("../dist/services/whatIfEffects");
const { planYearSplit } = require("../dist/services/yearSplit");
const { pendingPlanFromReconciliation } = require("../dist/services/monthMixForecast");
const { countsAsWantsWhenUnmapped } = require("../dist/models/UnmappedPlan");

const bucketing = {
  lines: [
    { bucket: "Needs", line: 50 },
    { bucket: "Wants", line: 30 },
    { bucket: "Savings", line: 20 },
  ],
  categories: new Map([
    ["Salary", { isIncome: true, bucket: null }],
    ["Rent", { isIncome: false, bucket: "Needs" }],
  ]),
  fallback: "Wants",
};
const flat = { investment_growth_rate: 7, savings_interest_rate: 4, inflation_rate: 0, income_growth_rate: 0 };

describe("one rule for an unmapped plan category (#2569)", () => {
  it("counts it as Wants unless the item is on an investment account", () => {
    expect(countsAsWantsWhenUnmapped("cash")).to.equal(true);
    expect(countsAsWantsWhenUnmapped("credit")).to.equal(true);
    expect(countsAsWantsWhenUnmapped(undefined)).to.equal(true);
    expect(countsAsWantsWhenUnmapped("investment")).to.equal(false);
  });

  describe("What-if and plan lines", () => {
    it("puts an unmapped line in Wants", () => {
      expect(lineKind({ category: "Dining Out", amount: -300, account_type: "cash" }, bucketing)).to.deep.equal({ kind: "bucket", bucket: "Wants" });
    });

    it("leaves an unmapped line on an investment account out of every bucket", () => {
      expect(lineKind({ category: "Brokerage", amount: -300, account_type: "investment" }, bucketing)).to.equal(null);
      const totals = addAmount(emptyTotals(), { category: "Brokerage", amount: -300, account_type: "investment" }, -300, bucketing);
      expect(totals.spend.size).to.equal(0);
    });

    it("keeps a mapped line on an investment account where its category puts it", () => {
      expect(lineKind({ category: "Rent", amount: -1, account_type: "investment" }, bucketing)).to.deep.equal({ kind: "bucket", bucket: "Needs" });
    });
  });

  describe("Year's later rows", () => {
    const plan = { Salary: 60000, Rent: -24000, "Dining Out": -6000, Brokerage: -6000 };
    const wantsShare = (split) => Math.round(split.find((s) => s.bucket === "Wants").share);

    it("counts unmapped plan in Wants", () => {
      expect(wantsShare(planYearSplit(plan, bucketing, flat, 0))).to.equal(20);
    });

    it("leaves out the part of an unmapped category that sits on an investment account", () => {
      expect(wantsShare(planYearSplit(plan, bucketing, flat, 0, { Brokerage: -6000 }))).to.equal(10);
    });
  });

  describe("Home's plan still to come", () => {
    const pending = (account_type) =>
      pendingPlanFromReconciliation(
        { unmatched_forecasts: [{ category: "Dining Out", forecasted_amount: -300, account_type }], unmatched_transactions: [] },
        new Map(),
      );

    it("counts an unmapped item as unbucketed spending, which lands in Wants", () => {
      expect(pending("cash").unbucketedSpend).to.equal(300);
    });

    it("leaves out an unmapped item on an investment account", () => {
      expect(pending("investment").unbucketedSpend).to.equal(0);
    });
  });

  describe("Month's plan breakdown", () => {
    let repository;
    let dbManager;
    const wants = async () => {
      const result = await repository.getMonthlyRuleBreakdown("2025-06", undefined, "forecast");
      return result.rule_categories.find((c) => c.rule_category_name === "Wants").actual_amount;
    };

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(`test/data/test-unmapped-plan-${Date.now()}.sqlite`);
      repository = new BudgetRuleRepository(dbManager);
      await dbManager.waitUntilReady();
      const ruleId = await repository.createBudgetRule("50/30/20", "");
      await repository.createRuleCategory(ruleId, "Needs", 50, 0);
      await repository.createRuleCategory(ruleId, "Wants", 30, 1);
      await repository.createRuleCategory(ruleId, "Savings", 20, 2);
      await repository.setActiveBudgetRule(ruleId);
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    beforeEach(async () => {
      await dbManager.runAsync("DELETE FROM forecasts");
      await dbManager.runAsync("DELETE FROM categories");
      await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (1, 'Dining Out', NULL)");
    });

    const plan = (accountType) =>
      dbManager.runAsync(
        `INSERT INTO forecasts (category, amount, frequency, target_month, account_type) VALUES ('Dining Out', -300, 'monthly', '2025-01', '${accountType}')`,
      );

    it("counts an unmapped category as Wants", async () => {
      await plan("cash");
      expect(await wants()).to.equal(300);
    });

    it("leaves out an unmapped category on an investment account", async () => {
      await plan("investment");
      expect(await wants()).to.equal(0);
    });
  });
});
