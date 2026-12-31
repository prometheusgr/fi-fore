// What-if effect helpers: lines by frequency, payback, the split and the year net worth falls below $0 (#2465).

const { expect } = require("chai");
const {
  addAmount,
  belowZeroYear,
  emptyTotals,
  horizonPoints,
  monthlyOf,
  paybackMonth,
  runsFrom,
  splitOf,
  upFrontOf,
} = require("../dist/services/whatIfEffects");

const line = (item, startMonth = "2027-01", endMonth = null) => ({ item: { id: 1, ...item }, startMonth, endMonth });

const bucketing = {
  lines: [
    { bucket: "Needs", line: 50 },
    { bucket: "Wants", line: 30 },
    { bucket: "Savings", line: 20 },
  ],
  categories: new Map([
    ["Paycheck", { isIncome: true, bucket: null }],
    ["Rent", { isIncome: false, bucket: "Needs" }],
    ["Transfers", { isIncome: false, bucket: null }],
  ]),
  fallback: "Wants",
};

describe("whatIfEffects helpers (#2465)", () => {
  it("counts each recurring line by its frequency, one-time lines as money up front", () => {
    const lines = [
      line({ amount: -100, frequency: "monthly" }),
      line({ amount: -300, frequency: "quarterly" }),
      line({ amount: -1200, frequency: "yearly" }),
      line({ amount: -600, frequency: "monthly", interval_months: 2 }),
      line({ amount: -5000, frequency: "once", target_month: "2027-01" }),
    ];
    expect(monthlyOf(lines)).to.equal(-600);
    expect(upFrontOf(lines)).to.equal(5000);
  });

  it("runs from the month its last recurring line starts, inside its what-if's months", () => {
    expect(runsFrom([line({ amount: -1, frequency: "monthly", target_month: "2027-05" }), line({ amount: -1, frequency: "monthly" }, "2027-03")])).to.equal("2027-05");
    expect(runsFrom([line({ amount: -1, frequency: "monthly", target_month: "2026-01" }, "2027-03")])).to.equal("2027-03");
    expect(runsFrom([line({ amount: -1, frequency: "once", target_month: "2027-05" })])).to.equal(null);
  });

  describe("paybackMonth", () => {
    const refinance = [line({ amount: -300, frequency: "once", target_month: "2027-01" }), line({ amount: 100, frequency: "monthly", target_month: "2027-02" })];

    it("is the month the running total is back to $0", () => {
      expect(paybackMonth(refinance, "2030-12")).to.equal("2027-04");
    });

    it("is null past the last month, with nothing up front, or when the saving ends first", () => {
      expect(paybackMonth(refinance, "2027-03")).to.equal(null);
      expect(paybackMonth([line({ amount: 100, frequency: "monthly" })], "2030-12")).to.equal(null);
      const ending = [refinance[0], line({ amount: 100, frequency: "monthly", target_month: "2027-02", end_month: "2027-03" })];
      expect(paybackMonth(ending, "2030-12")).to.equal(null);
    });

    it("is the month of the cost when savings before it already cover it", () => {
      const early = [line({ amount: 100, frequency: "monthly", target_month: "2027-01" }), line({ amount: -150, frequency: "once", target_month: "2027-03" })];
      expect(paybackMonth(early, "2030-12")).to.equal("2027-03");
    });
  });

  describe("splitOf", () => {
    const totals = [
      [{ category: "Paycheck", amount: 1000 }, 1000],
      [{ category: "Rent", amount: -500 }, -500],
      [{ category: "Dining", amount: -100 }, -100],
      [{ category: "Transfers", amount: -50 }, -50],
    ].reduce((sum, [item, amount]) => addAmount(sum, item, amount, bucketing), emptyTotals());

    it("puts an unknown category in the fallback bucket and leaves an Ignore one out; Savings is what is left", () => {
      expect(splitOf(totals, bucketing)).to.deep.equal([
        { bucket: "Needs", share: 50, line: 50 },
        { bucket: "Wants", share: 10, line: 30 },
        { bucket: "Savings", share: 40, line: 20 },
      ]);
    });

    it("lowers a bucket's spending for a line coming in", () => {
      const lower = addAmount(totals, { category: "Rent", amount: 100 }, 100, bucketing);
      expect(splitOf(lower, bucketing)[0].share).to.equal(40);
    });

    it("has no shares with no money in", () => {
      expect(splitOf(emptyTotals(), bucketing).map((row) => row.share)).to.deep.equal([null, null, null]);
    });
  });

  it("names the first year below $0, and the horizons from this year", () => {
    const yearly = { 2026: 500, 2027: 100, 2028: -50, 2029: -10, 2030: 20 };
    expect(belowZeroYear(yearly)).to.equal(2028);
    expect(belowZeroYear({ 2026: 1 })).to.equal(null);
    expect(horizonPoints(yearly, 2026, [1, 4])).to.deep.equal([
      { year: 2027, netWorth: 100 },
      { year: 2030, netWorth: 20 },
    ]);
  });
});
