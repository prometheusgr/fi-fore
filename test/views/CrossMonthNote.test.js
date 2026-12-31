const { expect } = require("chai");
const { generateSummarySection } = require("../../dist/views/reconciliation/components/SummarySection");
const { generateCategoryViewSection } = require("../../dist/views/reconciliation/sections/CategoryViewSection");

const summary = {
  total_forecasted_income: 4000,
  total_actual_income: 6000,
  income_variance: 2000,
  income_variance_percent: 50,
  total_forecasted_expenses: -80,
  total_actual_expenses: -80,
  expenses_variance: 0,
  expenses_variance_percent: 0,
  net_forecasted: 3920,
  net_actual: 5920,
  net_variance: 2000,
  net_variance_percent: 51,
};

const paycheckOut = {
  flow: "income",
  direction: "out",
  date: "2026-11-28",
  description: "ACME <Payroll>",
  amount: 2000,
  other_month: "2026-12",
};

const phoneIn = {
  flow: "expenses",
  direction: "in",
  date: "2026-09-30",
  description: "VERIZON",
  amount: -80,
  other_month: "2026-09",
};

function cardNote(html, flow) {
  const match = html.match(new RegExp(`<div class="cross-month-note" data-testid="cross-month-note-${flow}">([\\s\\S]*?)</div>`));
  return match ? match[1] : null;
}

describe("Cross-month note on the month's totals (#1467)", () => {
  it("names a transaction counted toward next month's plan under Income, with date and amount", () => {
    const html = generateSummarySection({ ...summary, cross_month_matches: [paycheckOut] });
    const note = cardNote(html, "income");

    expect(note).to.include("⇄");
    expect(note).to.include("ACME &lt;Payroll&gt;");
    expect(note).to.include("Nov 28, 2026");
    expect(note).to.include("$2,000.00");
    expect(note).to.include("counts toward December 2026");
    expect(cardNote(html, "expenses")).to.equal(null);
  });

  it("names a forecast paid in another month under Expenses", () => {
    const html = generateSummarySection({ ...summary, cross_month_matches: [phoneIn] });
    const note = cardNote(html, "expenses");

    expect(note).to.include("VERIZON");
    expect(note).to.include("Sep 30, 2026");
    expect(note).to.include("$80.00");
    expect(note).to.include("paid in September 2026");
  });

  it("adds no note when no match crosses the month edge", () => {
    expect(generateSummarySection({ ...summary, cross_month_matches: [] })).not.to.include("cross-month-note");
    expect(generateSummarySection(summary)).not.to.include("cross-month-note");
  });

  it("shows the notes under the category tables when Days passes them", () => {
    const income = [
      {
        category: "Salary",
        category_id: 2,
        forecasted_total: 2000,
        actual_total: 4000,
        transaction_count: 2,
        forecast_count: 1,
        matched_count: 1,
        open_count: 0,
        open_charge_count: 0,
        variance: 2000,
        variance_percent: 100,
        transactions: [],
        forecasts: [],
      },
    ];
    const html = generateCategoryViewSection([], "2026-11", ["cash"], {
      income,
      crossMonth: [paycheckOut],
    });

    expect(cardNote(html, "income")).to.include("counts toward December 2026");
    expect(html.indexOf("cross-month-note-income")).to.be.greaterThan(html.indexOf("category-income-total"));
  });
});

describe("Cross-month item rows (#1467)", () => {
  const forecastPaidLastMonth = {
    forecast_id: 1,
    category: "Salary",
    forecasted_amount: 2000,
    frequency: "monthly",
    notes: "Paycheck",
    status: "matched",
    is_matched: true,
    match_id: 9,
    transaction_id: 2,
    transaction_date: "2026-11-28",
    transaction_description: "ACME Payroll",
    actual_amount: 2000,
  };

  function render(item, month = "2026-12") {
    const category = {
      category: "Salary",
      category_id: 2,
      forecasted_total: 2000,
      actual_total: 0,
      transaction_count: 0,
      forecast_count: 1,
      matched_count: 1,
      open_count: 0,
      open_charge_count: 0,
      variance: -2000,
      variance_percent: -100,
      transactions: [],
      forecasts: [item],
    };
    return generateCategoryViewSection([], month, ["cash"], { income: [category] });
  }

  it("says which month's transaction paid a forecast matched across the month edge", () => {
    expect(render(forecastPaidLastMonth)).to.match(/⇄[^<]*<\/span>\s*Paid by a Nov 28, 2026 transaction/);
  });

  it("keeps the plain Matched chip when the transaction is in the same month", () => {
    const html = render({ ...forecastPaidLastMonth, transaction_date: "2026-12-12" });
    expect(html).not.to.include("Paid by a");
    expect(html).not.to.include("⇄");
  });

  it("marks a transaction matched to another month's forecast with the icon as well as words", () => {
    const transaction = {
      transaction_id: 2,
      date: "2026-11-28",
      account: "Checking",
      description: "ACME Payroll",
      amount: 2000,
      category: "Salary",
      status: "matched",
      match_id: 9,
      is_matched: true,
      forecasted_amount: 2000,
      matched_forecast_month: "2026-12",
    };
    const category = {
      category: "Salary",
      category_id: 2,
      forecasted_total: 0,
      actual_total: 2000,
      transaction_count: 1,
      forecast_count: 0,
      matched_count: 0,
      open_count: 0,
      open_charge_count: 0,
      variance: 2000,
      variance_percent: 0,
      transactions: [transaction],
      forecasts: [],
    };
    const html = generateCategoryViewSection([], "2026-11", ["cash"], { income: [category] });
    expect(html).to.match(/⇄[^<]*<\/span>\s*Matched to Dec 2026 plan/);
  });
});
