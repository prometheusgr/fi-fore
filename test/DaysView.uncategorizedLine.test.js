const { expect } = require("chai");
const { renderDaysView } = require("../dist/views/DaysView");

function data(uncategorizedCount) {
  return {
    currentMonth: "2025-01",
    categories: [],
    accountTypes: ["cash", "credit"],
    reconciliation: {
      summary: { cross_month_matches: [] },
      unmatched_transactions: [],
      reviewed_forecasts: [],
      reviewed_transactions: [],
      unmatched_forecasts: [],
      forecast_items: [],
      transactions: [],
      transfer_transactions: [],
      matched_pairs: [],
    },
    offAmount: [],
    today: "2025-01-15",
    tab: "review",
    uncategorizedCount,
  };
}

describe("Needs review links uncategorized charges to To sort (#2425, #2480)", () => {
  it("names the count and links to the month on To sort", () => {
    const html = renderDaysView(data(3));
    expect(html).to.include('data-testid="uncategorized-merchants-line"');
    expect(html).to.include("3 transactions have no category");
    const link = html.match(/<a [^>]*data-testid="uncategorized-merchants-link"[^>]*>/)[0];
    expect(link).to.include("/api/categories?show=to-sort");
    expect(link).to.include("dateFrom=2025-01-01&amp;dateTo=2025-01-31");
  });

  it("shows no line when every charge has a category", () => {
    expect(renderDaysView(data(0))).not.to.include("uncategorized-merchants-line");
  });
});
