const { expect } = require("chai");
const {
  RATIO_READING_MIN_GAP_PTS,
  mixVerdict,
  pendingPlanFromReconciliation,
  typicalStillToCome,
  monthShareLeft,
  budgetCoveredMonths,
  sumOutsideBudgets,
  addTypicalUnplanned,
  plannedThisMonth,
} = require("../dist/services/monthMixForecast");

const ratios = (needs, wants, savings) => [
  { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs },
  { categoryName: "Wants", targetPercentage: 30, actualPercentage: wants },
  { categoryName: "Savings", targetPercentage: 20, actualPercentage: savings },
];

describe("RATIO_READING_MIN_GAP_PTS", () => {
  it("fixes the reading threshold at 3 points", () => {
    expect(RATIO_READING_MIN_GAP_PTS).to.equal(3);
  });
});

describe("mixVerdict", () => {
  it("calls an over-saved bucket good news, not an overspend", () => {
    const verdict = mixVerdict(ratios(50, 30, 47));
    expect(verdict.level).to.equal("success");
    expect(verdict.badge).to.equal("✓ On Track");
    expect(verdict.reading).to.equal("Savings is 27 pts above target");
  });

  it("never headlines an under-spent Needs or Wants", () => {
    const verdict = mixVerdict(ratios(40, 30, 20));
    expect(verdict.level).to.equal("success");
    expect(verdict.reading).to.equal("On target");
    expect(mixVerdict(ratios(50, 2, 48)).reading).to.equal("Savings is 28 pts above target");
  });

  it("leads with Needs over even when Wants is further under (#1013)", () => {
    const verdict = mixVerdict(ratios(69, 2, 29));
    expect(verdict.reading).to.equal("Needs is 19 pts over target");
  });

  it("reads Needs over, then Savings under, then Wants over, whatever the size", () => {
    expect(mixVerdict(ratios(54, 40, 6)).reading).to.equal("Needs is 4 pts over target");
    expect(mixVerdict(ratios(48, 46, 6)).reading).to.equal("Savings is 14 pts under target");
    expect(mixVerdict(ratios(40, 50, 10)).reading).to.equal("Savings is 10 pts under target");
  });

  it("flags Needs or Wants over target and Savings under target", () => {
    expect(mixVerdict(ratios(56, 30, 20))).to.include({ level: "warning", badge: "⚠ Needs high", reading: "Needs is 6 pts over target" });
    expect(mixVerdict(ratios(50, 36, 20))).to.include({ level: "warning", badge: "⚠ Wants high" });
    expect(mixVerdict(ratios(50, 30, 15))).to.include({ level: "warning", badge: "⚠ Savings low", reading: "Savings is 5 pts under target" });
  });

  it("alerts on several flagged buckets and reads the one that matters most", () => {
    const verdict = mixVerdict(ratios(55, 38, 7));
    expect(verdict).to.include({ level: "alert", badge: "⚠ Review spending", reading: "Needs is 5 pts over target" });
  });

  it("reads the flagged gap even when a bigger gap is good news", () => {
    const verdict = mixVerdict(ratios(40, 34, 26));
    expect(verdict.level).to.equal("warning");
    expect(verdict.reading).to.equal("Wants is 4 pts over target");
  });

  it("is On target below the threshold", () => {
    expect(mixVerdict(ratios(52, 29, 19))).to.include({ level: "success", badge: "✓ On Track", reading: "On target" });
  });
});

describe("pendingPlanFromReconciliation reviewed charges (#1378)", () => {
  const buckets = new Map([["Rent", { ruleCategoryId: 1, isIncome: false }]]);

  it("lets a charge marked reviewed pay its category's open plan item, so the bucket counts it once", () => {
    const result = pendingPlanFromReconciliation(
      {
        unmatched_forecasts: [{ category: "Rent", forecasted_amount: -1800 }],
        unmatched_transactions: [],
        reviewed_transactions: [{ transaction_id: 9, category: "Rent", amount: -1800 }],
      },
      buckets,
    );
    expect(result.spend).to.equal(0);
  });
});

describe("pendingPlanFromReconciliation paid but unmatched items (#1366)", () => {
  const buckets = new Map([
    ["Rent", { ruleCategoryId: 1, isIncome: false }],
    ["Pay", { ruleCategoryId: null, isIncome: true }],
  ]);
  const plan = (category, forecasted_amount) => ({ category, forecasted_amount });
  const paid = (category, amount) => ({ category, amount });
  const pending = (forecasts, transactions) =>
    pendingPlanFromReconciliation(
      { unmatched_forecasts: forecasts, unmatched_transactions: transactions },
      buckets,
    );

  it("drops a plan item the same category already paid in full", () => {
    const result = pending([plan("Rent", -1800)], [paid("Rent", -1800)]);
    expect(result.spend).to.equal(0);
    expect(result.spendByCategory.get("Rent")).to.equal(undefined);
  });

  it("keeps only what is left when the payment was smaller than the plan", () => {
    const result = pending([plan("Rent", -1800)], [paid("Rent", -1000)]);
    expect(result.spend).to.equal(800);
  });

  it("never goes below zero when the payment was larger than the plan", () => {
    const result = pending([plan("Rent", -1800)], [paid("Rent", -2000)]);
    expect(result.spend).to.equal(0);
  });

  it("uses one payment once across several plan items in the category", () => {
    const result = pending([plan("Rent", -1000), plan("Rent", -1000)], [paid("Rent", -1500)]);
    expect(result.spend).to.equal(500);
  });

  it("drops unmatched planned income the same way", () => {
    const result = pending([plan("Pay", 4000)], [paid("Pay", 4000)]);
    expect(result.income).to.equal(0);
  });

  it("ignores a payment of the opposite sign, like a refund", () => {
    const result = pending([plan("Rent", -1800)], [paid("Rent", 300)]);
    expect(result.spend).to.equal(1800);
  });

  it("leaves a plan item alone when nothing was paid in its category", () => {
    const result = pending([plan("Rent", -1800)], [paid("Dining", -50)]);
    expect(result.spend).to.equal(1800);
  });

  it("leaves a category with its own budget to the budget's netting", () => {
    const result = pendingPlanFromReconciliation(
      {
        unmatched_forecasts: [plan("Rent", -1800)],
        unmatched_transactions: [paid("Rent", -1800)],
        category_forecast_aggregations: [{ forecast: { category: "Rent" }, forecastAmount: -500, actualTotal: -100 }],
      },
      buckets,
    );
    expect(result.spend).to.equal(1800 + 400);
  });

  it("pays the first plan item in full and the next partly", () => {
    const result = pending([plan("Rent", -1000), plan("Rent", -1000)], [paid("Rent", -1250.1)]);
    expect(result.spend).to.equal(749.9);
  });
});

describe("pendingPlanFromReconciliation uncategorized plan items (#1501)", () => {
  const pending = (forecasts) =>
    pendingPlanFromReconciliation({ unmatched_forecasts: forecasts, unmatched_transactions: [] }, new Map());

  it("projects an open uncategorized deposit as income, as the plan mix does", () => {
    const result = pending([{ category: "Uncategorized", forecasted_amount: 500 }]);
    expect(result.income).to.equal(500);
    expect(result.spend).to.equal(0);
  });

  it("still projects an open uncategorized charge as unbucketed spending", () => {
    const result = pending([{ category: "Uncategorized", forecasted_amount: -80 }]);
    expect(result.income).to.equal(0);
    expect(result.unbucketedSpend).to.equal(80);
  });
});

describe("pendingPlanFromReconciliation recurring plan still to come (#1815)", () => {
  const buckets = new Map([
    ["Streaming", { ruleCategoryId: 2, isIncome: false }],
    ["Concert", { ruleCategoryId: 2, isIncome: false }],
  ]);

  it("keeps the still-to-come part of recurring plan items by category, one-off items left out", () => {
    const result = pendingPlanFromReconciliation(
      {
        unmatched_forecasts: [
          { category: "Streaming", forecasted_amount: -15, frequency: "monthly" },
          { category: "Concert", forecasted_amount: -120, frequency: "once" },
        ],
        unmatched_transactions: [],
      },
      buckets,
    );
    expect(result.recurringByCategory.get("Streaming")).to.equal(15);
    expect(result.recurringByCategory.has("Concert")).to.equal(false);
    expect(result.spendByCategory.get("Concert")).to.equal(120);
  });
});

describe("typicalStillToCome (#2664)", () => {
  const WANTS = 2;
  const NEEDS = 1;
  const row = (category, amount, ruleCategoryId = WANTS) => ({ category, ruleCategoryId, amount });
  const window = [row("Dining", 1200), row("Rent", 6000, NEEDS), row("Gifts", 600), row("Uncategorized", 90, null)];

  it("averages each unplanned category's window spending over the months of history, less what this month already spent", () => {
    const lines = typicalStillToCome(3, window, new Set(["Rent"]), [row("Dining", 100)], 1);
    expect(lines).to.deep.equal([
      { category: "Dining", ruleCategoryId: WANTS, typical: 400, stillToCome: 300 },
      { category: "Gifts", ruleCategoryId: WANTS, typical: 200, stillToCome: 200 },
    ]);
  });

  it("adds nothing for a category already at or above its typical spending", () => {
    expect(typicalStillToCome(3, window, new Set(["Rent", "Gifts"]), [row("Dining", 450)], 1)).to.deep.equal([]);
  });

  it("adds nothing under three months of history", () => {
    expect(typicalStillToCome(2, window, new Set(), [], 1)).to.deep.equal([]);
  });

  it("keeps each effective bucket apart, as actuals do, and spreads what the month spent across them by their typical", () => {
    const lines = typicalStillToCome(3, [...window, row("Dining", 270, NEEDS)], new Set(["Rent", "Gifts"]), [row("Dining", 49, NEEDS)], 1);
    expect(lines).to.deep.equal([
      { category: "Dining", ruleCategoryId: WANTS, typical: 400, stillToCome: 360 },
      { category: "Dining", ruleCategoryId: NEEDS, typical: 90, stillToCome: 81 },
    ]);
  });

  it("subtracts a charge this month put in another bucket from the category's typical", () => {
    const lines = typicalStillToCome(3, [row("Groceries", 900, NEEDS)], new Set(), [row("Groceries", 280, WANTS)], 1);
    expect(lines).to.deep.equal([{ category: "Groceries", ruleCategoryId: NEEDS, typical: 300, stillToCome: 20 }]);
  });

  it("caps still to come at the typical's share of the days left in the month (#2673)", () => {
    const lines = typicalStillToCome(3, [row("Coffee", 120), row("Gifts", 600)], new Set(), [row("Gifts", 150)], 1 / 31);
    expect(lines).to.deep.equal([
      { category: "Gifts", ruleCategoryId: WANTS, typical: 200, stillToCome: 6.45 },
      { category: "Coffee", ruleCategoryId: WANTS, typical: 40, stillToCome: 1.29 },
    ]);
  });

  it("keeps typical less spent when that is smaller than the days-left share (#2673)", () => {
    const lines = typicalStillToCome(3, [row("Gifts", 600)], new Set(), [row("Gifts", 180)], 0.5);
    expect(lines).to.deep.equal([{ category: "Gifts", ruleCategoryId: WANTS, typical: 200, stillToCome: 20 }]);
  });
});

describe("monthShareLeft (#2673)", () => {
  it("counts today among the days left in this month", () => {
    expect(monthShareLeft("2026-12", "2026-12-31")).to.equal(1 / 31);
    expect(monthShareLeft("2026-12", "2026-12-01")).to.equal(1);
  });

  it("leaves none of a past month and all of a future one", () => {
    expect(monthShareLeft("2026-11", "2026-12-15")).to.equal(0);
    expect(monthShareLeft("2027-01", "2026-12-15")).to.equal(1);
  });
});

describe("budgetCoveredMonths (#2674)", () => {
  const budget = (category, frequency, target_month, end_month = null) => ({ category, frequency, target_month, end_month });

  it("keys each month a category budget applied, for its category and every category under it", () => {
    const coveredBy = new Map([["Food", ["Food", "Coffee"]], ["Gifts", ["Gifts"]]]);
    const covered = budgetCoveredMonths(
      [budget("Gifts", "once", "2025-12"), budget("Food", "monthly", "2025-01", "2025-02")],
      ["2025-01", "2025-02", "2025-03", "2025-12"],
      coveredBy,
    );
    expect([...covered].sort()).to.deep.equal(["2025-01|Coffee", "2025-01|Food", "2025-02|Coffee", "2025-02|Food", "2025-12|Gifts"]);
  });
});

describe("sumOutsideBudgets (#2674)", () => {
  it("nets each category and bucket over the months no category budget covered", () => {
    const rows = [
      { month: "2025-01", category: "Gifts", ruleCategoryId: 2, amount: 600 },
      { month: "2025-02", category: "Gifts", ruleCategoryId: 2, amount: 40 },
      { month: "2025-03", category: "Gifts", ruleCategoryId: 2, amount: -10 },
      { month: "2025-02", category: "Gifts", ruleCategoryId: 1, amount: 5 },
    ];
    expect(sumOutsideBudgets(rows, new Set(["2025-01|Gifts"]))).to.deep.equal([
      { category: "Gifts", ruleCategoryId: 2, amount: 30 },
      { category: "Gifts", ruleCategoryId: 1, amount: 5 },
    ]);
  });
});

describe("addTypicalUnplanned (#2664)", () => {
  const empty = () => pendingPlanFromReconciliation({ unmatched_forecasts: [], unmatched_transactions: [] }, new Map());

  it("adds typical spending still to come to its effective bucket and keeps it apart from the plan", () => {
    const lines = [
      { category: "Dining", ruleCategoryId: 2, typical: 400, stillToCome: 300 },
      { category: "Gifts", ruleCategoryId: null, typical: 200, stillToCome: 200 },
    ];
    const pending = addTypicalUnplanned(empty(), lines);
    expect(pending.spendByRuleCategory.get(2)).to.equal(300);
    expect(pending.unbucketedSpend).to.equal(200);
    expect(pending.spend).to.equal(500);
    expect(pending.typicalSpend).to.equal(500);
    expect(pending.typical).to.deep.equal(lines);
    expect(pending.spendByCategory.size).to.equal(0);
  });
});

describe("plannedThisMonth (#2664)", () => {
  it("names the month's plan item categories and everything a category budget covers", async () => {
    const reconciliation = {
      forecast_items: [
        { category: "Rent", forecast_type: "transaction" },
        { category: "Food", forecast_type: "category" },
      ],
    };
    const covered = async (name) => (name === "Food" ? ["Food", "Dining", "Groceries"] : [name]);

    expect([...(await plannedThisMonth(reconciliation, covered))].sort()).to.deep.equal(["Dining", "Food", "Groceries", "Rent"]);
  });
});
