const { expect } = require("chai");
const {
  NEEDS_FIRST_STREAK_MONTHS,
  needsFirstAnchor,
  needsFirstReading,
  needsFirstWindow,
} = require("../dist/services/needsFirstReading");
const { INCOME_BAND_PREFERENCE, needsBenchmarkForBand } = require("../dist/services/incomeBand");

const month = (m, income, needs) => ({ month: m, income, needs });
const BENCHMARK = 67.8;
const rows = [
  { category: "Rent", amount: 6000 },
  { category: "Car payment", amount: 1500 },
  { category: "Childcare", amount: 1200 },
  { category: "Groceries", amount: 300 },
];

describe("needsFirstReading (#616)", () => {
  const over = [month("2026-08", 4000, 3000), month("2026-09", 4000, 3000), month("2026-10", 4000, 3000)];

  it("streak is three months", () => {
    expect(NEEDS_FIRST_STREAK_MONTHS).to.equal(3);
  });

  it("gives no reading on two months above the band", () => {
    expect(needsFirstReading(over.slice(1), BENCHMARK, rows)).to.equal(null);
  });

  it("reads three months above the band", () => {
    const reading = needsFirstReading(over, BENCHMARK, rows);
    expect(reading.months).to.deep.equal(["2026-08", "2026-09", "2026-10"]);
    expect(reading.needsRatio).to.equal(75);
    expect(reading.benchmark).to.equal(BENCHMARK);
  });

  it("gives no reading when one month breaks the streak", () => {
    const broken = [over[0], month("2026-09", 4000, 2000), over[2]];
    expect(needsFirstReading(broken, BENCHMARK, rows)).to.equal(null);
  });

  it("gives no reading when the band is unset", () => {
    expect(needsFirstReading(over, null, rows)).to.equal(null);
  });

  it("gives no reading when a month has no income to measure against", () => {
    const noIncome = [over[0], month("2026-09", 0, 3000), over[2]];
    expect(needsFirstReading(noIncome, BENCHMARK, rows)).to.equal(null);
  });

  it("does not read a month sitting exactly on the band as above it", () => {
    const onBand = [over[0], month("2026-09", 1000, 678), over[2]];
    expect(needsFirstReading(onBand, BENCHMARK, rows)).to.equal(null);
  });

  it("states the gap in dollars and the income where Needs sit on the line, averaged per month (#1814)", () => {
    const window = [month("2026-08", 5000, 3000), month("2026-09", 5000, 3280), month("2026-10", 5000, 3140)];
    const reading = needsFirstReading(window, 50, rows);
    expect(reading.needs).to.equal(3140);
    expect(reading.line).to.equal(2500);
    expect(reading.aboveLine).to.equal(640);
    expect(reading.incomeWhereOnLine).to.equal(6280);
  });

  it("reads the gap past income without clamping (#1814)", () => {
    const tight = [month("2026-08", 3000, 3300), month("2026-09", 3000, 3300), month("2026-10", 3000, 3000)];
    const reading = needsFirstReading(tight, BENCHMARK, rows);
    expect(reading.needsRatio).to.equal(106.7);
    expect(reading.needs).to.equal(3200);
    expect(reading.line).to.equal(2034);
    expect(reading.aboveLine).to.equal(1166);
    expect(reading.incomeWhereOnLine).to.equal(4719.76);
  });

  it("names the three largest Needs categories with their share of Needs", () => {
    const reading = needsFirstReading(over, BENCHMARK, rows);
    expect(reading.parts).to.deep.equal([
      { category: "Rent", amount: 6000, share: 67 },
      { category: "Car payment", amount: 1500, share: 17 },
      { category: "Childcare", amount: 1200, share: 13 },
    ]);
  });

  it("windows the three months ending at the anchor", () => {
    expect(needsFirstWindow("2026-02")).to.deep.equal(["2025-12", "2026-01", "2026-02"]);
  });

  it("anchors on the period's last complete month, never the month still running", () => {
    expect(needsFirstAnchor({ first: "2026-09", last: "2026-09" }, "2026-11")).to.equal("2026-09");
    expect(needsFirstAnchor({ first: "2026-11", last: "2026-11" }, "2026-11")).to.equal("2026-10");
    expect(needsFirstAnchor({ first: "2026-01", last: "2026-12" }, "2026-11")).to.equal("2026-10");
  });

  it("has no anchor for a period that has not started", () => {
    expect(needsFirstAnchor({ first: "2026-12", last: "2026-12" }, "2026-11")).to.equal(null);
    expect(needsFirstAnchor({ first: "2030-01", last: "2030-12" }, "2026-11")).to.equal(null);
  });

  it("shares the parts out of their own total so they never exceed it", () => {
    const reading = needsFirstReading(over, BENCHMARK, [{ category: "Rent", amount: 3000 }, { category: "Car payment", amount: 1000 }]);
    expect(reading.parts.map((part) => part.share)).to.deep.equal([75, 25]);
  });
});

describe("needsBenchmarkForBand (#616)", () => {
  it("reads the band's needs share of pre-tax income from the CE 2024 dataset", () => {
    expect(INCOME_BAND_PREFERENCE).to.equal("benchmark_income_band");
    expect(needsBenchmarkForBand("q3")).to.equal(67.8);
    expect(needsBenchmarkForBand("q5")).to.equal(37.3);
  });

  it("has no benchmark when the band is unset or unknown", () => {
    expect(needsBenchmarkForBand(null)).to.equal(null);
    expect(needsBenchmarkForBand("q9")).to.equal(null);
  });
});

describe("loadNeedsFirst (#616)", () => {
  const { loadNeedsFirst } = require("../dist/services/needsFirstReading");
  const prefs = (values) => ({ getPreference: async (key) => values[key] ?? null });
  const rules = () => {
    const calls = [];
    return { calls, getNeedsFirstReading: async (anchor, benchmark) => (calls.push([anchor, benchmark]), { anchor }) };
  };
  const month = { first: "2026-10", last: "2026-10" };

  it("reads the band's benchmark on the period's anchor", async () => {
    const budgetRules = rules();
    await loadNeedsFirst(prefs({ benchmark_income_band: "q3" }), budgetRules, month, "2026-11");
    expect(budgetRules.calls).to.deep.equal([["2026-10", 67.8]]);
  });

  it("stays away once dismissed, with no band, or for a period not yet started", async () => {
    const budgetRules = rules();
    expect(await loadNeedsFirst(prefs({ benchmark_income_band: "q3", needs_first_dismissed: "true" }), budgetRules, month, "2026-11")).to.equal(null);
    expect(await loadNeedsFirst(prefs({}), budgetRules, month, "2026-11")).to.equal(null);
    expect(await loadNeedsFirst(prefs({ benchmark_income_band: "q3" }), budgetRules, { first: "2027-01", last: "2027-12" }, "2026-11")).to.equal(null);
    expect(budgetRules.calls).to.deep.equal([]);
  });
});
