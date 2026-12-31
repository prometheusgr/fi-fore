/**
 * #398: views escape the month wherever they interpolate it into markup.
 */

const { expect } = require("chai");
const { generateReconciliationView } = require("../../dist/views/ReconciliationView");
const {
  generateCategoryViewSection,
} = require("../../dist/views/reconciliation/sections/CategoryViewSection");

const MALICIOUS = '2026-01"><img src=x onerror=alert(1)>';

const reconciliation = {
  summary: Object.fromEntries(
    [
      "matched_pairs", "matched_transactions", "matched_forecasts",
      "unmatched_transactions", "unmatched_forecasts", "match_rate",
      "total_matched_amount", "total_forecast_amount", "accuracy_rate",
      "total_actual_income", "total_forecasted_income", "income_variance",
      "income_variance_percent", "total_actual_expenses",
      "total_forecasted_expenses", "expenses_variance",
      "expenses_variance_percent", "net_actual", "net_forecasted",
      "net_variance", "net_variance_percent",
    ].map((key) => [key, 0]),
  ),
  forecast_items: [],
  transactions: [],
  transfer_transactions: [],
  unmatched_transactions: [],
  reviewed_forecasts: [],
  reviewed_transactions: [],
  unmatched_forecasts: [],
  matched_pairs: [],
  category_forecast_aggregations: [],
};

describe("Reconciliation month escaping (#398)", function () {
  it("escapes the month in the reconciliation view", function () {
    const html = generateReconciliationView(reconciliation, [], MALICIOUS);

    expect(html).to.not.include("<img src=x");
    expect(html).to.include('data-recon-month="2026-01&quot;&gt;&lt;img');
  });

  it("escapes the month in the category view section", function () {
    const html = generateCategoryViewSection([], MALICIOUS, ["cash"]);

    expect(html).to.not.include("<img src=x");
    expect(html).to.include('data-month="2026-01&quot;&gt;&lt;img');
  });
});
