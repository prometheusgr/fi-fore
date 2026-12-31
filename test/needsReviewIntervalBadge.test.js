const { expect } = require("chai");
const { withForecastMatch } = require("../dist/application/usecases/monthlyReconciliationSteps");
const { getFrequencyBadge } = require("../dist/views/components/Badges");

describe("Needs Review rows keep the forecast's interval (#1731)", () => {
  const status = { reviewedKeys: new Set(), delayedTo: new Map(), cancelledIds: new Set() };
  const forecast = { id: 1, category: "Insurance", amount: -50, frequency: "monthly", interval_months: 2, target_month: "2026-01" };

  it("carries interval_months so the badge reads every 2 months", () => {
    const row = withForecastMatch({ forecast, occurrenceMonth: "2026-03", delayedFrom: undefined }, undefined, status);
    expect(row.interval_months).to.equal(2);
    expect(getFrequencyBadge(row)).to.contain("every 2 months");
  });
});
