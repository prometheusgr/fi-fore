// #1723: the Mix period badge shows the verdict the service computed; the view holds no ratio rule.

const { expect } = require("chai");
const { generateSimplifiedRatioPeriod } = require("../../dist/views/BudgetRatioSummaryWidget");

const summary = (verdict) => ({
  period: "2026-01_2026-01",
  periodLabel: "Actual",
  ratios: [
    { categoryName: "Needs", targetPercentage: 50, actualPercentage: 50, variance: 0 },
    { categoryName: "Wants", targetPercentage: 30, actualPercentage: 30, variance: 0 },
    { categoryName: "Savings", targetPercentage: 20, actualPercentage: 20, variance: 0 },
  ],
  averageIncome: 4000,
  monthsIncluded: 1,
  verdict,
});

describe("Mix period badge (#1723)", () => {
  it("shows the verdict from the view data", () => {
    const html = generateSimplifiedRatioPeriod(summary({ level: "alert", badge: "⚠ Review spending", reading: "x" }), "current");

    expect(html).to.include('<span class="status-badge status-alert">⚠ Review spending</span>');
  });

  it("reads a plan's verdict neutral, with no glyph", () => {
    const html = generateSimplifiedRatioPeriod(summary({ level: "success", badge: "✓ On Track", reading: "x" }), "future");

    expect(html).to.include('<span class="status-badge status-planned">On Track</span>');
  });

  it("shows no badge without a verdict", () => {
    expect(generateSimplifiedRatioPeriod(summary(undefined), "current")).to.not.include("status-badge");
  });
});
