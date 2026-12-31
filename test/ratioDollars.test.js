/**
 * #2201: the Ratio card's dollars per bucket, on the shares' own denominator.
 */
const { expect } = require("chai");
const { ratioDollars, largestRatioGap } = require("../dist/services/ratioDollars");

function summary(label, rows, extra = {}) {
  const amounts = Object.fromEntries(rows.map(([name, , amount]) => [name.toLowerCase(), amount]));
  const total = rows.reduce((sum, [, , amount]) => sum + amount, 0);
  return {
    period: "2026-11_2026-11",
    periodLabel: label,
    monthsIncluded: 1,
    averageIncome: 6200,
    actualAmounts: amounts,
    ratios: rows.map(([name, target, amount, pendingAmount]) => ({
      categoryName: name,
      targetPercentage: target,
      actualPercentage: (amount / total) * 100,
      variance: 0,
      ...(pendingAmount === undefined ? {} : { pendingPercentage: (pendingAmount / total) * 100 }),
    })),
    ...extra,
  };
}

const forecast = summary("Forecast", [
  ["Needs", 50, 3350],
  ["Wants", 30, 1550],
  ["Savings", 20, 1300],
]);
const current = summary("Current", [
  ["Needs", 50, 3530, 1050],
  ["Wants", 30, 1730, 310],
  ["Savings", 20, 940, 300],
]);

describe("ratioDollars (#2201)", () => {
  it("gives each bucket its target, plan and actual in dollars, with shares", () => {
    const [needs] = ratioDollars(forecast, current);

    expect(needs).to.include({ bucket: "Needs", targetPercentage: 50, target: 3100, plan: 3350, planShare: 54, actual: 3530, actualShare: 57 });
  });

  it("splits actual into spent and plan still to come", () => {
    const [needs, wants] = ratioDollars(forecast, current);

    expect(needs).to.include({ spent: 2480, pending: 1050 });
    expect(wants).to.include({ spent: 1420, pending: 310 });
  });

  it("states the gap to target in dollars and in points", () => {
    const [needs, wants, savings] = ratioDollars(forecast, current);

    expect(needs).to.include({ gap: 430, gapPoints: 7, planGap: 250 });
    expect(wants).to.include({ gap: -130, gapPoints: -2 });
    expect(savings).to.include({ gap: -300, gapPoints: -5 });
  });

  it("takes target dollars from actual's total, as its shares are", () => {
    const over = summary("Current", [
      ["Needs", 50, 5000],
      ["Wants", 30, 3000],
      ["Savings", 20, 0],
    ]);

    expect(ratioDollars(null, over)[0]).to.include({ target: 4000, gap: 1000 });
  });

  it("reads plan alone before any spending", () => {
    const [needs] = ratioDollars(forecast, null);

    expect(needs).to.include({ plan: 3350, actual: null, spent: null, pending: null, gap: null, target: 3100, planGap: 250 });
  });

  it("reads actual alone with no plan", () => {
    const [needs] = ratioDollars(null, current);

    expect(needs).to.include({ plan: null, planShare: null, planGap: null, actual: 3530 });
  });

  it("keeps a bucket only the plan has, with actual at zero (#1775)", () => {
    const plan = summary("Forecast", [
      ["Needs", 50, 3000],
      ["Wants", 30, 2000],
      ["Savings", 20, 1200],
    ]);
    const spent = summary("Current", [
      ["Needs", 50, 3000],
      ["Wants", 30, 3200],
    ]);

    const savings = ratioDollars(plan, spent).find((row) => row.bucket === "Savings");
    expect(savings).to.include({ actual: 0, actualShare: 0, plan: 1200 });
  });

  it("keeps cents, so the views can show them in a tooltip", () => {
    const odd = summary("Current", [
      ["Needs", 50, 3000.37],
      ["Wants", 30, 1999.5],
      ["Savings", 20, 1000.13],
    ]);

    expect(ratioDollars(null, odd)[0]).to.include({ actual: 3000.37, target: 3000, gap: 0.37 });
  });

  it("orders Needs, Wants, Savings", () => {
    const shuffled = summary("Current", [
      ["Savings", 20, 900],
      ["Needs", 50, 3600],
      ["Wants", 30, 1700],
    ]);

    expect(ratioDollars(null, shuffled).map((row) => row.bucket)).to.deep.equal(["Needs", "Wants", "Savings"]);
  });

  it("falls back to share of income when a summary has no amounts", () => {
    const { actualAmounts: _amounts, ...bare } = current;
    const [needs] = ratioDollars(null, { ...bare, averageIncome: 6200 });

    expect(needs.actual).to.equal(3530);
  });
});

describe("largestRatioGap (#2201)", () => {
  it("names the bucket furthest from target and how much the plan explains", () => {
    const gap = largestRatioGap(ratioDollars(forecast, current));

    expect(gap).to.deep.equal({ bucket: "Needs", gap: 430, planGap: 250, spendingGap: 180, savings: false });
  });

  it("is null when every bucket is within a dollar of target", () => {
    const even = summary("Current", [
      ["Needs", 50, 3100],
      ["Wants", 30, 1860],
      ["Savings", 20, 1240],
    ]);

    expect(largestRatioGap(ratioDollars(null, even))).to.equal(null);
  });

  it("is null before any spending", () => {
    expect(largestRatioGap(ratioDollars(forecast, null))).to.equal(null);
  });
});
