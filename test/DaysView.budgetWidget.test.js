const { expect } = require("chai");

let DaysView;
try {
  DaysView = require("../dist/views/DaysView");
} catch {
  DaysView = require("../src/views/DaysView");
}

const { renderDaysView } = DaysView;

function createMockDaysViewData(overrides = {}) {
  return {
    currentMonth: "2026-03",
    categories: [],
    budgetBreakdown: {
      month: "2026-03",
      income: 5000,
      rule_categories: [
        {
          rule_category_id: 1,
          rule_category_name: "Needs",
          target_amount: 2500,
          target_percentage: 50,
          actual_amount: -2000,
          difference: 500,
          percentage_actual: 40,
          color_code: "#4caf50",
        },
        {
          rule_category_id: 2,
          rule_category_name: "Wants",
          target_amount: 1500,
          target_percentage: 30,
          actual_amount: -1000,
          difference: 500,
          percentage_actual: 20,
          color_code: "#ff9800",
        },
        {
          rule_category_id: 3,
          rule_category_name: "Savings",
          target_amount: 1000,
          target_percentage: 20,
          actual_amount: -500,
          difference: 500,
          percentage_actual: 10,
          color_code: "#2196f3",
        },
      ],
      uncategorized_amount: 0,
    },
    categoryData: new Map(),
    accountBalances: {
      cash: { actual: 1000, forecast: 1100 },
      credit: { actual: -500, forecast: -450 },
      investment: { actual: 5000, forecast: 5200 },
    },
    accountTypes: ["cash", "credit"],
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

    priorMonthCashBalance: null,
    cashChurnData: {
      totalInflows: 0,
      totalOutflows: 0,
      inflowCount: 0,
      outflowCount: 0,
    },
    cashForecastData: {
      incomeTotal: 0,
      expenseTotal: 0,
      incomeItemCount: 0,
      expenseItemCount: 0,
    },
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

describe("DaysView - Budget Widget De-scoped", () => {
  it("does not render the budget widget", () => {
    const html = renderDaysView(createMockDaysViewData());

    expect(html).to.not.include("budget-rule-widget");
  });

  it("removes monthly overview and keeps the account type filter when widget is hidden", () => {
    const html = renderDaysView(createMockDaysViewData());

    expect(html).to.not.include("Monthly Overview");
    expect(html).to.not.include('id="summary-section"');
    expect(html).to.include('id="filter-section"');
  });
});
