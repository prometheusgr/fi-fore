// Year's split year by year (#2485): later years from the plan, grown as the projection grows them, and the one reading line.

const { expect } = require("chai");
const { planYearSplit, yearSplitOf, splitReading } = require("../dist/services/yearSplit");

const bucketing = {
  lines: [
    { bucket: "Needs", line: 50 },
    { bucket: "Wants", line: 30 },
    { bucket: "Savings", line: 20 },
  ],
  categories: new Map([
    ["Salary", { isIncome: true, bucket: null }],
    ["Rent", { isIncome: false, bucket: "Needs" }],
    ["Dining", { isIncome: false, bucket: "Wants" }],
    ["Brokerage", { isIncome: false, bucket: "Savings" }],
  ]),
  fallback: "Wants",
};

const plan = { Salary: 60000, Rent: -24000, Dining: -6000, Brokerage: -6000 };
const flat = { investment_growth_rate: 7, savings_interest_rate: 4, inflation_rate: 3, income_growth_rate: 0 };
const even = { ...flat, income_growth_rate: 3 };
const share = (split, bucket) => Math.round(split.find((s) => s.bucket === bucket).share);

describe("yearSplit (#2485)", () => {
  describe("planYearSplit", () => {
    it("reads the plan's year as What-if reads its month: Savings is what Needs and Wants leave", () => {
      const split = planYearSplit(plan, bucketing, flat, 0);
      expect(split.map((s) => [s.bucket, Math.round(s.share), s.line])).to.deep.equal([
        ["Needs", 40, 50],
        ["Wants", 10, 30],
        ["Savings", 50, 20],
      ]);
    });

    it("inflates Needs and Wants by the inflation rate and grows income by the income growth rate", () => {
      const split = planYearSplit(plan, bucketing, flat, 10);
      expect(share(split, "Needs")).to.equal(Math.round((24000 * 1.03 ** 10 / 60000) * 100));
    });

    it("holds the split steady when income grows as fast as prices (#2057)", () => {
      expect(share(planYearSplit(plan, bucketing, even, 10), "Needs")).to.equal(40);
    });

    it("has no shares with no money in", () => {
      expect(planYearSplit({ Rent: -100 }, bucketing, flat, 1).every((s) => s.share === null)).to.equal(true);
    });
  });

  describe("yearSplitOf", () => {
    it("divides each bucket's counted spending by money in, Savings the rest or its own if more", () => {
      const split = yearSplitOf(1000, new Map([["Needs", 460], ["Wants", 70], ["Savings", 100]]), bucketing.lines);
      expect(split.map((s) => Math.round(s.share))).to.deep.equal([46, 7, 47]);
    });
  });

  describe("splitReading", () => {
    const rows = (needs) => needs.map((n, i) => ({ year: 2026 + i, split: [
      { bucket: "Needs", share: n, line: 50 },
      { bucket: "Wants", share: 6, line: 30 },
      { bucket: "Savings", share: 100 - n - 6, line: 20 },
    ] }));

    it("finds the first year a bucket passes its standard and where it ends", () => {
      expect(splitReading(rows([46, 53, 60, 69]))).to.deep.equal({
        kind: "outside", bucket: "Needs", line: 50, isFloor: false, already: false,
        from: { year: 2027, share: 53 }, last: { year: 2029, share: 69 },
      });
    });

    it("marks a bucket already past its standard in the first year", () => {
      const reading = splitReading(rows([53, 55]));
      expect(reading.already).to.equal(true);
      expect(reading.from).to.deep.equal({ year: 2026, share: 53 });
    });

    it("reads Savings as a floor", () => {
      const savings = [30, 18].map((s, i) => ({ year: 2026 + i, split: [
        { bucket: "Needs", share: 40, line: 50 },
        { bucket: "Wants", share: 30, line: 30 },
        { bucket: "Savings", share: s, line: 20 },
      ] }));
      expect(splitReading(savings)).to.include({ kind: "outside", bucket: "Savings", isFloor: true });
    });

    it("says the split stays within its standards when no bucket leaves them", () => {
      expect(splitReading(rows([40, 45]))).to.deep.equal({ kind: "within", lines: [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30 }, { bucket: "Savings", line: 20 }], lastYear: 2027 });
    });

    it("has no reading without shares", () => {
      expect(splitReading([{ year: 2026, split: [] }])).to.equal(null);
    });
  });
});
