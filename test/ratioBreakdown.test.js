const { expect } = require("chai");
const { ratioBreakdown } = require("../dist/services/ratioBreakdown");

// #1290: every ratio shows how it is calculated and which categories feed it.
const summary = {
  period: "2026-11_2026-11",
  periodLabel: "Actual",
  averageIncome: 4000,
  monthsIncluded: 1,
  ratios: [
    { categoryName: "Needs", targetPercentage: 50, actualPercentage: 45, variance: -5 },
    { categoryName: "Wants", targetPercentage: 30, actualPercentage: 7.5, variance: -22.5 },
    { categoryName: "Savings", targetPercentage: 20, actualPercentage: 47.5, variance: 27.5 },
  ],
  actualAmounts: { needs: 1800, wants: 300, savings: 1900 },
};

const rows = [
  { category: "Groceries", bucket: "Needs", amount: 300 },
  { category: "Rent", bucket: "Needs", amount: 1500 },
  { category: "Dining", bucket: "Wants", amount: 200 },
  { category: "Brokerage", bucket: "Savings", amount: 400 },
];

const sum = (values) => Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;

describe("ratioBreakdown (#1290)", () => {
  it("lists each bucket with its amount and the share the bar shows", () => {
    const breakdown = ratioBreakdown(summary, rows);

    expect(breakdown.total).to.equal(4000);
    expect(breakdown.buckets.map((b) => [b.bucket, b.amount, b.share])).to.deep.equal([
      ["Needs", 1800, 45],
      ["Wants", 300, 7.5],
      ["Savings", 1900, 47.5],
    ]);
  });

  it("lists a bucket's categories largest first", () => {
    const needs = ratioBreakdown(summary, rows).buckets[0];

    expect(needs.parts).to.deep.equal([
      { category: "Rent", amount: 1500 },
      { category: "Groceries", amount: 300 },
    ]);
  });

  it("names what no category explains, so the parts always add up to the bucket", () => {
    const breakdown = ratioBreakdown(summary, rows);

    for (const bucket of breakdown.buckets) {
      expect(sum([...bucket.parts.map((part) => part.amount), bucket.rest])).to.equal(bucket.amount);
    }
    expect(breakdown.buckets[1].rest).to.equal(100);
    expect(breakdown.buckets[2].rest).to.equal(1500);
  });

  it("bucket amounts add up to the total the shares are taken of", () => {
    const breakdown = ratioBreakdown(summary, rows);

    expect(sum(breakdown.buckets.map((bucket) => bucket.amount))).to.equal(breakdown.total);
  });

  it("lists buckets in Needs, Wants, Savings order whatever order the rule stores them in", () => {
    const stored = { ...summary, ratios: [summary.ratios[2], summary.ratios[0], summary.ratios[1]] };

    expect(ratioBreakdown(stored, rows).buckets.map((b) => b.bucket)).to.deep.equal(["Needs", "Wants", "Savings"]);
  });

  it("carries spending with no category beside the buckets, not in their total (#1404)", () => {
    const breakdown = ratioBreakdown({ ...summary, uncategorizedAmount: 187.69 }, rows);

    expect(breakdown.uncategorized).to.equal(187.69);
    expect(breakdown.total).to.equal(4000);
  });

  it("adds a category's rows within its bucket", () => {
    const needs = ratioBreakdown(summary, [...rows, { category: "Rent", bucket: "needs", amount: 0.5 }]).buckets[0];

    expect(needs.parts[0]).to.deep.equal({ category: "Rent", amount: 1500.5 });
    expect(needs.rest).to.equal(-0.5);
  });
});
