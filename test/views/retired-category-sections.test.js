/**
 * #389: the single Categories view replaces the old Category Breakdown and
 * Category Reconciliation sections on Days and Reconciliation.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { renderDaysView } = require("../../dist/views/DaysView");
const { generateReconciliationView } = require("../../dist/views/ReconciliationView");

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

function daysHtml(overrides = {}) {
  return renderDaysView({
    currentMonth: "2026-03",
    categories: [],
    accountBalances: {
      cash: { actual: 0, forecast: 0 },
      credit: { actual: 0, forecast: 0 },
      investment: { actual: 0, forecast: 0 },
    },
    accountTypes: ["cash", "credit", "investment"],
    reconciliation,
    categoryReconciliation: [],

    priorMonthCashBalance: null,
    cashChurnData: { totalInflows: 0, totalOutflows: 0, inflowCount: 0, outflowCount: 0 },
    cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0 },
    offAmount: [],
    checkIn: {
      lastReconciledAt: null,
      lastImportedAt: null,
      newCount: 0,
      matchedCount: 0,
      attentionCount: 0,
      reviewedCount: 0,
      firstAttentionMonth: null,
    },
    ...overrides,
  });
}

function jumpToNav(html) {
  const start = html.indexOf('<nav class="jump-to-nav">');
  return html.slice(start, html.indexOf("</nav>", start));
}

describe("Retired category sections (#389)", () => {
  describe("Days", () => {
    const html = daysHtml();

    it("no longer renders Category Breakdown or Category Reconciliation", () => {
      expect(html).to.not.include("Category Breakdown");
      expect(html).to.not.include("Category Reconciliation");
      expect(html).to.not.include('id="category-reconciliation"');
      expect(html).to.not.include('id="recent-activity"');
      expect(html).to.not.include("category-reconciliation-section");
    });

    it("has one Categories tab, which renders the Categories section (#2336)", () => {
      expect(html).to.include('data-testid="days-tab-categories"');
      expect(html).to.not.include("Category Details");
      expect(daysHtml({ tab: "categories" })).to.include('id="categories"');
    });
  });

  describe("Reconciliation", () => {
    const html = generateReconciliationView(reconciliation, [], "2026-03");

    it("no longer renders the old category section", () => {
      expect(html).to.not.include("category-reconciliation-section");
      expect(html).to.not.include("Category Reconciliation");
      expect(html).to.not.include("recon-category-parent");
    });

    it("jump-to Categories points at the Categories section", () => {
      expect(jumpToNav(html)).to.include('href="#category-view-section"');
      expect(html).to.include('id="category-view-section"');
    });
  });

  it("reconciliation.js no longer defines the old section's globals", () => {
    const js = fs.readFileSync(
      path.join(__dirname, "../../public/reconciliation-controller.js"),
      "utf8",
    );
    for (const name of [
      "toggleReconCategory",
      "expandAllReconCategories",
      "collapseAllReconCategories",
      "refreshCategoryReconciliation",
    ]) {
      expect(js, name).to.not.include(name);
    }
  });
});
