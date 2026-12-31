const { expect } = require("chai");
const { gapContributors, GAP_CONTRIBUTOR_COUNT } = require("../dist/services/monthMixForecast");

const ratios = (needs, wants, savings) => [
  { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs },
  { categoryName: "Wants", targetPercentage: 30, actualPercentage: wants },
  { categoryName: "Savings", targetPercentage: 20, actualPercentage: savings },
];

const spend = [
  { category: "Rent", bucket: "Needs", amount: 1800 },
  { category: "Groceries", bucket: "Needs", amount: 600 },
  { category: "Restaurants", bucket: "Wants", amount: 640 },
  { category: "Travel", bucket: "Wants", amount: 410 },
  { category: "Shopping", bucket: "Wants", amount: 220 },
  { category: "Media", bucket: "Wants", amount: 30 },
  { category: "Brokerage", bucket: "Savings", amount: 200 },
];

describe("gapContributors (#1140)", () => {
  it("names three contributors: enough for the cause, short enough to glance at", () => {
    expect(GAP_CONTRIBUTOR_COUNT).to.equal(3);
  });

  it("lists the largest categories in the bucket that is over target", () => {
    expect(gapContributors(ratios(42, 38, 20), spend)).to.deep.equal({
      bucket: "Wants",
      items: [
        { category: "Restaurants", amount: 640 },
        { category: "Travel", amount: 410 },
        { category: "Shopping", amount: 220 },
      ],
    });
  });

  it("follows the reading: Needs over leads even when Wants is further over", () => {
    expect(gapContributors(ratios(60, 40, 0), spend).bucket).to.equal("Needs");
  });

  it("for Savings under target lists the largest spending that took its share", () => {
    const result = gapContributors(ratios(48, 46, 6), spend);
    expect(result.bucket).to.equal("Savings");
    expect(result.items.map((item) => item.category)).to.deep.equal(["Rent", "Restaurants", "Groceries"]);
  });

  it("sums a category's rows and treats a bucket stored as Invest as Savings", () => {
    const rows = [
      { category: "Travel", bucket: "Wants", amount: 100 },
      { category: "Travel", bucket: "Wants", amount: 250 },
      { category: "Media", bucket: "Wants", amount: 300 },
      { category: "Brokerage", bucket: "Invest", amount: 900 },
    ];
    const result = gapContributors(ratios(50, 40, 10), rows);
    expect(result.items).to.deep.equal([
      { category: "Travel", amount: 350 },
      { category: "Media", amount: 300 },
    ]);
  });

  it("is null when there is no flagged gap", () => {
    expect(gapContributors(ratios(50, 30, 20), spend)).to.equal(null);
    expect(gapContributors(ratios(40, 30, 30), spend)).to.equal(null);
    expect(gapContributors(ratios(60, 30, 10), [])).to.equal(null);
  });
});
