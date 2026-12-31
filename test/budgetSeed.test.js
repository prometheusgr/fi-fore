/**
 * #1093: the amount a new category budget is seeded with on Days.
 */
const { expect } = require("chai");
const {
  seedBudgetAmount,
  BUDGET_SEED_LOOKBACK_MONTHS,
  DEFAULT_BUDGET_FREQUENCY,
} = require("../dist/utils/budgetSeed");

describe("seedBudgetAmount (#1093)", () => {
  it("looks back 3 months and defaults to monthly", () => {
    expect(BUDGET_SEED_LOOKBACK_MONTHS).to.equal(3);
    expect(DEFAULT_BUDGET_FREQUENCY).to.equal("monthly");
  });

  it("seeds this month's spending first", () => {
    expect(seedBudgetAmount(412.5, 900)).to.deep.equal({ amount: 412.5, source: "this-month" });
  });

  it("falls back to the average over the lookback months when nothing is spent this month", () => {
    expect(seedBudgetAmount(0, 900)).to.deep.equal({ amount: 300, source: "average" });
  });

  it("rounds the average to cents", () => {
    expect(seedBudgetAmount(0, 100)).to.deep.equal({ amount: 33.33, source: "average" });
  });

  it("leaves the amount empty when there is no spending at all", () => {
    expect(seedBudgetAmount(0, 0)).to.deep.equal({ amount: null, source: "none" });
  });

  it("treats refunds that net a month positive as no spending", () => {
    expect(seedBudgetAmount(-20, -5)).to.deep.equal({ amount: null, source: "none" });
  });

  it("ignores spending that rounds to zero cents", () => {
    expect(seedBudgetAmount(0.001, 300)).to.deep.equal({ amount: 100, source: "average" });
  });
});
