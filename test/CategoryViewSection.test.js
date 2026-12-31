const { expect } = require("chai");

let CategoryViewSection;
try {
  CategoryViewSection = require("../dist/views/reconciliation/sections/CategoryViewSection");
} catch {
  CategoryViewSection = require("../src/views/reconciliation/sections/CategoryViewSection");
}

const { generateCategoryViewSection } = CategoryViewSection;

const MONTH = "2026-03";

function openTransaction() {
  return {
    transaction_id: 11,
    date: "2026-03-04",
    account: "Test Account",
    description: "Weekly Shop",
    amount: -25,
    category: "Groceries",
    status: "open",
  };
}

function missedForecast() {
  return {
    forecast_id: 21,
    category: "Groceries",
    forecasted_amount: -70,
    frequency: "once",
    notes: "Plan",
    status: "open",
  };
}

function category(overrides = {}) {
  return {
    category: "Groceries",
    forecasted_total: -70,
    actual_total: -25,
    variance: 45,
    variance_percent: 64,
    forecast_count: 1,
    transaction_count: 1,
    matched_count: 0,
    open_count: 1, open_charge_count: 1,
    category_id: 1,
    transactions: [openTransaction()],
    forecasts: [missedForecast()],
    ...overrides,
  };
}

function render(categories) {
  return generateCategoryViewSection(categories, MONTH, ["cash"]);
}

/**
 * #399: Categories section follow-ups - the match control ranks against the
 * item's own amount, the Missed status shows once, and the total row uses the
 * same status cell as the category rows.
 */
describe("CategoryViewSection", () => {
  it("gives the match control the transaction's own amount and description", () => {
    const html = render([category()]);

    expect(html).to.include('data-source-amount="-25"');
    expect(html).to.include('data-source-desc="Weekly Shop"');
  });

  it("shows the Missed status once and keeps the compact match control", () => {
    const html = render([category()]);

    expect(html).to.not.include("MISSED FORECAST");
    expect(html).to.include("btn-show-match-options-icon");
  });

  it("gives the total row the same status cell as the category rows", () => {
    const html = render([category({ open_count: 0 })]);

    const total = html.slice(html.indexOf('data-testid="category-total"'));
    expect(total).to.include("✓ Reviewed");
    expect(total).to.not.include("0 open");
  });

  it("shows the open count in the total row when items are open", () => {
    const html = render([category()]);

    const total = html.slice(html.indexOf('data-testid="category-total"'));
    expect(total).to.include("1 open");
  });

  it("names the plan item its pencil changes (#1410)", () => {
    const html = render([category({ forecasts: [{ ...missedForecast(), notes: "Car <insurance>" }] })]);

    expect(html).to.match(
      /class="forecast-category-button"[^>]*title="Change category of Car &lt;insurance&gt;" aria-label="Change category of Car &lt;insurance&gt;"/,
    );
  });

  it("names the forecast month a transaction matched to when it is another month (#1461)", () => {
    const matched = { ...openTransaction(), status: "matched", match_id: 5, matched_forecast_month: "2026-04" };
    const html = render([category({ transactions: [matched], forecasts: [], matched_count: 1, open_count: 0, open_charge_count: 0 })]);

    expect(html).to.match(/Matched to [^<]*2026[^<]* plan|Matched to Apr[^<]* plan/);
  });
});
