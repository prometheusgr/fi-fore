const { expect } = require("chai");
const { generateSummarySection } = require("../../dist/views/reconciliation/components/SummarySection");

const summary = {
  total_forecasted_income: 5000,
  total_actual_income: 0,
  income_variance: -5000,
  income_variance_percent: -100,
  total_forecasted_expenses: -4000,
  total_actual_expenses: -100,
  expenses_variance: -500,
  expenses_variance_percent: 97.5,
  net_forecasted: 1000,
  net_actual: -100,
  net_variance: -1100,
  net_variance_percent: -110,
};

describe("generateSummarySection for a month in progress (#1049)", () => {
  it("colors the variance badges by direction once the month is closed", () => {
    const html = generateSummarySection(summary);
    expect(html).to.include("variance-negative");
    expect(html).to.include("variance-positive");
  });

  it("keeps the badges neutral while the month is in progress", () => {
    const html = generateSummarySection(summary, { inProgress: true });
    expect(html).not.to.include("variance-negative");
    expect(html).not.to.include("variance-positive");
    expect(html.match(/variance-neutral/g)).to.have.length(3);
  });
});

describe("variance chips carry a word beside the tint (#1251)", () => {
  const chips = (html) => [...html.matchAll(/<div class="variance-indicator[^"]*">([\s\S]*?)<\/div>/g)].map((m) => m[1]);

  it("says Under plan, Over plan or Behind plan on a closed month", () => {
    const [income, expenses, net] = chips(generateSummarySection(summary));
    expect(income).to.include("Below plan");
    expect(expenses).to.include("Under plan");
    expect(net).to.include("Behind plan");
  });

  it("says Over plan when expenses exceed plan and Above plan when income does", () => {
    const [income, expenses, net] = chips(
      generateSummarySection({ ...summary, income_variance: 10, expenses_variance: 10, net_variance: 10 }),
    );
    expect(income).to.include("Above plan");
    expect(expenses).to.include("Over plan");
    expect(net).to.include("Ahead of plan");
  });

  it("says On plan at zero and adds no verdict while the month is in progress", () => {
    const zero = chips(generateSummarySection({ ...summary, income_variance: 0, expenses_variance: 0, net_variance: 0 }));
    for (const c of zero) expect(c).to.include("On plan");
    for (const c of chips(generateSummarySection(summary, { inProgress: true }))) {
      expect(c).to.not.match(/plan/);
    }
  });
});

describe("generateSummarySection: uncategorized deposits (#1484)", () => {
  it("says how much of Income is uncategorized deposits", () => {
    const html = generateSummarySection({ ...summary, uncategorized_income: 23743.67 });
    expect(html).to.match(/data-testid="income-uncategorized"[^>]*>Includes \$23,743\.67 uncategorized</);
  });

  it("adds no note when no deposit is uncategorized", () => {
    expect(generateSummarySection({ ...summary, uncategorized_income: 0 })).not.to.include("income-uncategorized");
    expect(generateSummarySection(summary)).not.to.include("income-uncategorized");
  });
});
