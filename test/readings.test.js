const { expect } = require("chai");
const {
  readingsFrom,
  withStreak,
  readingParts,
  renderReading,
  readingPieces,
  largestReading,
  renderWithinStandard,
  READING_STREAK_MONTHS,
} = require("../dist/services/readings");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");

const ACTUAL = { kind: "actual", month: "2026-10" };

function summary(shares, parts = {}) {
  const income = 5000;
  const ratios = Object.entries(shares).map(([name, [target, actual]]) => ({
    categoryName: name,
    targetPercentage: target,
    actualPercentage: actual,
    variance: actual - target,
  }));
  const buckets = ratios.map((r) => {
    const amount = (r.actualPercentage / 100) * income;
    const bucketParts = parts[r.categoryName] ?? [{ category: `${r.categoryName} thing`, amount }];
    const explained = bucketParts.reduce((s, p) => s + p.amount, 0);
    return { bucket: r.categoryName, amount, share: r.actualPercentage, parts: bucketParts, rest: amount - explained };
  });
  return {
    period: "2026-10",
    periodLabel: "Actual",
    ratios,
    averageIncome: income,
    monthsIncluded: 1,
    breakdown: { total: income, buckets, uncategorized: 0 },
  };
}

const ON_STANDARD = { Needs: [50, 51], Wants: [30, 29], Savings: [20, 20] };

describe("readingsFrom", () => {
  it("has no reading when every bucket is on its standard", () => {
    expect(readingsFrom(summary(ON_STANDARD), ACTUAL)).to.deep.equal([]);
  });

  it("reads a bucket over its standard: measure, standard, gap, horizon", () => {
    const [needs] = readingsFrom(summary({ ...ON_STANDARD, Needs: [50, 60] }), ACTUAL);
    expect(needs).to.include({ subject: "Needs", measure: 60, standard: 50, gap: 10, streak: 1 });
    expect(needs.horizon).to.deep.equal(ACTUAL);
  });

  it("reads a bucket under its standard with a negative gap", () => {
    const readings = readingsFrom(summary({ ...ON_STANDARD, Savings: [20, 12] }), ACTUAL);
    expect(readings.map((r) => [r.subject, r.gap])).to.deep.equal([["Savings", -8]]);
  });

  it("has no reading for an empty month", () => {
    expect(readingsFrom(null, ACTUAL)).to.deep.equal([]);
    expect(readingsFrom({ ...summary(ON_STANDARD), ratios: [] }, ACTUAL)).to.deep.equal([]);
  });

  it("reads a single-category bucket as 100% that category", () => {
    const s = summary({ ...ON_STANDARD, Needs: [50, 60] }, { Needs: [{ category: "Rent", amount: 3000 }] });
    expect(readingsFrom(s, ACTUAL)[0].parts).to.deep.equal([{ category: "Rent", share: 100 }]);
  });

  it("orders readings Needs, Wants, Savings", () => {
    const readings = readingsFrom(summary({ Savings: [20, 10], Wants: [30, 40], Needs: [50, 60] }), ACTUAL);
    expect(readings.map((r) => r.subject)).to.deep.equal(["Needs", "Wants", "Savings"]);
  });

  it("is deterministic", () => {
    const s = summary({ ...ON_STANDARD, Needs: [50, 60] });
    expect(readingsFrom(s, ACTUAL)).to.deep.equal(readingsFrom(s, ACTUAL));
  });
});

describe("readingParts", () => {
  it("lists the largest parts first and sums to 100", () => {
    const parts = readingParts({
      bucket: "Needs",
      amount: 3000,
      share: 60,
      parts: [
        { category: "Utilities", amount: 300 },
        { category: "Rent", amount: 2400 },
        { category: "Phone", amount: 150 },
        { category: "Water", amount: 100 },
        { category: "Refund", amount: -50 },
      ],
      rest: 100,
    });
    expect(parts.map((p) => p.category)).to.deep.equal(["Rent", "Utilities", "Phone", "other"]);
    expect(parts.reduce((s, p) => s + p.share, 0)).to.equal(100);
  });

  it("rounds thirds so the parts still sum to 100", () => {
    const parts = readingParts({
      bucket: "Wants",
      amount: 300,
      share: 6,
      parts: [
        { category: "A", amount: 100 },
        { category: "B", amount: 100 },
        { category: "C", amount: 100 },
      ],
      rest: 0,
    });
    expect(parts.map((p) => p.share).sort()).to.deep.equal([33, 33, 34]);
  });
});

describe("withStreak", () => {
  it("counts the months running the same way, up to the streak length", () => {
    const now = readingsFrom(summary({ ...ON_STANDARD, Needs: [50, 60] }), ACTUAL);
    const prior = [summary({ ...ON_STANDARD, Needs: [50, 58] }), summary({ ...ON_STANDARD, Needs: [50, 57] })];
    expect(withStreak(now, prior)[0].streak).to.equal(READING_STREAK_MONTHS);
  });

  it("stops at a month on standard or the other way", () => {
    const now = readingsFrom(summary({ ...ON_STANDARD, Needs: [50, 60] }), ACTUAL);
    const prior = [summary(ON_STANDARD), summary({ ...ON_STANDARD, Needs: [50, 60] })];
    expect(withStreak(now, prior)[0].streak).to.equal(1);
    const flipped = [summary({ ...ON_STANDARD, Needs: [50, 40] })];
    expect(withStreak(now, flipped)[0].streak).to.equal(1);
  });
});

describe("renderReading", () => {
  const needs = {
    subject: "Needs",
    measure: 60,
    standard: 50,
    gap: 10,
    parts: [
      { category: "rent", share: 80 },
      { category: "utilities", share: 10 },
      { category: "other", share: 10 },
    ],
    horizon: ACTUAL,
    streak: 3,
  };

  it("states measure, standard, gap, parts and the streak", () => {
    expect(renderReading(needs)).to.equal(
      "Needs are 60% of income, 10 points above the 50% standard: rent 80%, utilities 10%, other 10%. Three months running.",
    );
  });

  it("names the month of a forecast reading and says below for an under gap", () => {
    const text = renderReading({ ...needs, subject: "Savings", measure: 12, standard: 20, gap: -8, streak: 1, horizon: { kind: "forecast", month: "2027-01" } });
    expect(text).to.equal("In the plan for January 2027, Savings are 12% of income, 8 points below the 20% standard: rent 80%, utilities 10%, other 10%.");
  });

  // A product deny list for the copy guard; the readings name the household's own categories, never a product.
  const PRODUCT_NAMES = /\b(vanguard|fidelity|schwab|robinhood|ally|chase|amex|mint|ynab|index fund|etf|roth)\b/i;

  it("never prescribes, ranks or names a product, across over, under, actual and forecast", () => {
    const cases = [];
    for (const gap of [12, -9]) {
      for (const horizon of [ACTUAL, { kind: "forecast", month: "2027-03" }]) {
        for (const streak of [1, 2, 3]) cases.push({ ...needs, gap, measure: 50 + gap, horizon, streak });
      }
    }
    for (const reading of cases) {
      const text = renderReading(reading);
      expect(findVoiceBreaches(text), text).to.deep.equal([]);
      expect(text).to.not.match(PRODUCT_NAMES);
      expect(text).to.not.match(/percentile|%ile|than (most|other)/i);
    }
  });
});

describe("largestReading", () => {
  const reading = (subject, gap) => ({ subject, measure: 50 + gap, standard: 50, gap, parts: [], horizon: ACTUAL, streak: 1 });

  it("picks the largest gap whichever way it runs", () => {
    expect(largestReading([reading("Needs", 4), reading("Savings", -9), reading("Wants", 5)]).subject).to.equal("Savings");
  });

  it("keeps the earlier bucket on a tie", () => {
    expect(largestReading([reading("Needs", 5), reading("Wants", -5)]).subject).to.equal("Needs");
  });

  it("has none for no readings", () => {
    expect(largestReading([])).to.equal(null);
  });
});

describe("readingPieces", () => {
  const needs = {
    subject: "Needs",
    measure: 60,
    standard: 50,
    gap: 10,
    parts: [
      { category: "rent", share: 80 },
      { category: "other", share: 20 },
    ],
    horizon: ACTUAL,
    streak: 2,
  };

  it("splits the sentence around the parts and rebuilds the rendered text", () => {
    const { before, parts, after } = readingPieces(needs);
    expect(before).to.equal("Needs are 60% of income, 10 points above the 50% standard: ");
    expect(parts).to.deep.equal(needs.parts);
    expect(after).to.equal(". Two months running.");
    expect(before + parts.map((p) => `${p.category} ${p.share}%`).join(", ") + after).to.equal(renderReading(needs));
  });

  it("has no colon when there are no parts", () => {
    const { before, parts, after } = readingPieces({ ...needs, parts: [], streak: 1 });
    expect(before).to.equal("Needs are 60% of income, 10 points above the 50% standard");
    expect(parts).to.deep.equal([]);
    expect(after).to.equal(".");
  });
});

describe("renderWithinStandard", () => {
  it("says every bucket is within the standard", () => {
    expect(renderWithinStandard(ACTUAL, 3)).to.equal("All three buckets within the standard.");
  });

  it("names the month of a forecast", () => {
    expect(renderWithinStandard({ kind: "forecast", month: "2027-01" }, 3)).to.equal(
      "In the plan for January 2027, all three buckets within the standard.",
    );
  });

  it("states a count other than three in digits and passes the voice guard", () => {
    const text = renderWithinStandard(ACTUAL, 4);
    expect(text).to.equal("All 4 buckets within the standard.");
    expect(findVoiceBreaches(text)).to.deep.equal([]);
  });
});
