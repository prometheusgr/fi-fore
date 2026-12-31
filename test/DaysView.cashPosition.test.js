const { expect } = require("chai");

let DaysView;
try {
  DaysView = require("../dist/views/DaysView");
} catch {
  DaysView = require("../src/views/DaysView");
}

const { renderDaysView } = DaysView;

describe("DaysView - Cash Position Section", function () {
  function createMockDaysViewData(overrides = {}) {
    return {
      currentMonth: "2026-03",
      categories: [],
      budgetBreakdown: null,
      categoryData: new Map(),
      accountBalances: {
        cash: { actual: 5000, forecast: 6000 },
        credit: { actual: -1200, forecast: -1000 },
        investment: { actual: 15000, forecast: 15500 },
      },
      accountTypes: ["cash", "credit", "investment"],
      reconciliation: {
        summary: {
          matched_pairs: 0,
          matched_transactions: 0,
          matched_forecasts: 0,
          unmatched_transactions: 0,
          unmatched_forecasts: 0,
          match_rate: 0,
          total_matched_amount: 0,
          total_forecast_amount: 0,
          accuracy_rate: 0,
          total_actual_income: 0,
          total_forecasted_income: 0,
          income_variance: 0,
          income_variance_percent: 0,
          total_actual_expenses: 0,
          total_forecasted_expenses: 0,
          expenses_variance: 0,
          expenses_variance_percent: 0,
          net_actual: 0,
          net_forecasted: 0,
          net_variance: 0,
          net_variance_percent: 0,
        },
        unmatched_transactions: [],
        reviewed_forecasts: [],
        reviewed_transactions: [],
        unmatched_forecasts: [],
        forecast_items: [],
        transactions: [],
        transfer_transactions: [],
        matched_pairs: [],
        category_forecast_aggregations: [],
      },
      categoryReconciliation: [],
      ruleCategories: [],
      priorMonthCashBalance: 4500,
      cashChurnData: { totalInflows: 3000, totalOutflows: -2000, inflowCount: 5, outflowCount: 12 },
      cashForecastData: { incomeTotal: 2000, expenseTotal: -1500, incomeItemCount: 3, expenseItemCount: 8 },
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
    };
  }

  describe("Cash Position at Top", function () {
    it("should render cash-position section with correct data-testid", function () {
      const html = renderDaysView(createMockDaysViewData());
      expect(html).to.include('data-testid="cash-position-section"');
    });

    it("should contain the cash status widget inside cash-position section", function () {
      const html = renderDaysView(createMockDaysViewData());
      const cashPosStart = html.indexOf('data-testid="cash-position-section"');
      const cashPosSection = html.slice(cashPosStart);
      expect(cashPosSection).to.include('data-testid="cash-status-section"');
    });

    it("no longer renders cash runway, data freshness or Your mix, which live on Home (#1172)", function () {
      const html = renderDaysView(createMockDaysViewData());
      for (const gone of [
        "cash-health-widgets",
        "cash-runway-section",
        "data-freshness-section",
        "data-freshness-standalone",
        'data-testid="days-ratio"',
        "your-mix",
      ]) {
        expect(html, gone).to.not.include(gone);
      }
    });

    it("points to the overview on Home", function () {
      const html = renderDaysView(createMockDaysViewData());
      expect(html).to.match(/<a [^>]*href="\/home"[^>]*data-testid="days-home-link"[^>]*>Overview on Home/);
    });

    it("should not contain the recent transactions widget inside cash-position section", function () {
      const html = renderDaysView(createMockDaysViewData());
      const cashPosStart = html.indexOf('data-testid="cash-position-section"');
      const cashPosSection = html.slice(cashPosStart);
      expect(cashPosSection).to.not.include('data-testid="recent-transactions-widget"');
    });

    it("should not use two-column layout for cash position section", function () {
      const html = renderDaysView(createMockDaysViewData());
      const cashPosStart = html.indexOf('data-testid="cash-position-section"');
      const cashPosSection = html.slice(cashPosStart);
      expect(cashPosSection).to.not.include("days-two-column");
    });
  });

  describe("Cash tab (#2336)", function () {
    it("is a tab of its own, with no Jump to links", function () {
      const html = renderDaysView(createMockDaysViewData());
      expect(html).to.match(/data-testid="days-tab-cash"[^>]*aria-current="page"/);
      expect(html).to.not.include('href="#cash-position"');
      expect(html).to.not.include('href="#filters"');
      expect(html).to.not.include('href="#data-freshness"');
    });
  });
});
