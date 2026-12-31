const { expect } = require("chai");
const { cashForecastFromRows, cashStatusPlanRows } = require("../dist/utils/accountBalances");

const cashStatusForecast = (month, forecast, reconciliation) =>
  cashForecastFromRows(month, cashStatusPlanRows(month, forecast, reconciliation));
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
const { generateCashTiles } = require("../dist/views/days/CashTiles");

describe("cashStatusForecast (#884)", () => {
  const forecast = {
    month: "",
    income: { total: 2000, items: [{ category: "Pay", amount: 1500 }, { category: "Side job", amount: 500 }] },
    expenses: { total: -1500, items: [{ category: "Rent", amount: -1500 }] },
    netForecast: 500,
  };

  it("shows a closed month's whole plan, so a reconciled month is not $0", () => {
    expect(cashStatusForecast(addMonths(getCurrentMonth(), -1), forecast)).to.deep.equal({
      incomeTotal: 2000,
      expenseTotal: -1500,
      incomeItemCount: 2,
      expenseItemCount: 1,
      projectionBasis: "closed",
      projectionIncomeTotal: 0,
      projectionExpenseTotal: 0,
    });
  });

  it("keeps the current month's remaining forecast, which Projected EOM needs", () => {
    expect(cashStatusForecast(getCurrentMonth(), forecast)).to.deep.equal({
      incomeTotal: 2000,
      expenseTotal: -1500,
      incomeItemCount: 2,
      expenseItemCount: 1,
      projectionBasis: "remaining",
      projectionIncomeTotal: 2000,
      projectionExpenseTotal: -1500,
    });
  });

  it("shows a future month's whole plan too", () => {
    expect(cashStatusForecast(addMonths(getCurrentMonth(), 1), forecast)).to.deep.equal({
      incomeTotal: 2000,
      expenseTotal: -1500,
      incomeItemCount: 2,
      expenseItemCount: 1,
      projectionBasis: "plan",
      projectionIncomeTotal: 2000,
      projectionExpenseTotal: -1500,
    });
  });
});

describe("current-month Projected EOM adds only what is still to come (#1262)", () => {
  const forecast = {
    month: "",
    income: { total: 4000, items: [{ category: "Pay", amount: 4000 }] },
    expenses: { total: -1800, items: [{ category: "Rent", amount: -1800 }] },
    netForecast: 2200,
  };
  const item = (forecast_id, category, forecasted_amount, account_type = "cash") => ({
    forecast_id,
    category,
    forecasted_amount,
    account_type,
  });
  // Pay is still to come; Rent was paid (unmatched) and is in today's cash; the card plan is not cash.
  const reconciliation = {
    unmatched_forecasts: [item(1, "Pay", 4000), item(2, "Rent", -1800), item(3, "Fuel", -200, "credit")],
    unmatched_transactions: [{ transaction_id: 9, category: "Rent", amount: -1800 }],
    category_forecast_aggregations: [],
  };

  it("keeps the current month's whole plan as the original and what is still to come as remaining (#2256)", () => {
    const data = cashStatusForecast(getCurrentMonth(), forecast, reconciliation);
    expect(data).to.include({
      incomeTotal: 4000,
      expenseTotal: -1800,
      incomeItemCount: 1,
      expenseItemCount: 1,
      projectionBasis: "remaining",
      projectionIncomeTotal: 4000,
      projectionExpenseTotal: 0,
    });
  });

  it("projects EOM as current cash plus what is still to come, not the month's whole plan", () => {
    const html = generateCashTiles({
      currentMonth: getCurrentMonth(),
      accountBalances: {
        cash: { actual: 1000, forecast: 3200 - 1800 },
        credit: { actual: 0, forecast: 0 },
        investment: { actual: 0, forecast: 0 },
      },
      priorMonthCashBalance: 2800,
      cashChurnData: { totalInflows: 0, totalOutflows: -1800, inflowCount: 0, outflowCount: 1 },
      cashForecastData: cashStatusForecast(getCurrentMonth(), forecast, reconciliation),
      accountTypes: ["cash"],
      today: `${getCurrentMonth()}-10`,
    });
    const eom = html.slice(html.indexOf('data-testid="projected-cash-card"'));
    expect(eom).to.include("$5,000.00");
    expect(eom).not.to.include("$1,400.00");
  });
});

describe("remainingPlanRowsByFlow: what each plan row still has to come (#1287)", () => {
  const { remainingPlanRowsByFlow } = require("../dist/utils/accountBalances");
  const rows = (reconciliation) => remainingPlanRowsByFlow({ unmatched_transactions: [], ...reconciliation }, "cash");

  it("names the planned amount only for a part left: a budget nobody spent from is just its amount", () => {
    const { expense } = rows({
      unmatched_forecasts: [],
      category_forecast_aggregations: [
        { forecast: { category: "Groceries", account_type: "cash" }, forecastAmount: -400, actualTotal: 0 },
        { forecast: { category: "Fuel", account_type: "cash" }, forecastAmount: -100, actualTotal: -40 },
      ],
    });

    expect(expense.map((row) => [row.label, row.amount, row.planned])).to.deep.equal([
      ["Groceries", -400, null],
      ["Fuel", -60, -100],
    ]);
  });

  it("reads an unpaid item with sub-cent precision as whole, not as a part left", () => {
    const { expense } = rows({
      unmatched_forecasts: [{ category: "Rent", forecasted_amount: -33.335, account_type: "cash", notes: "Flat" }],
    });

    expect(expense[0].planned).to.equal(null);
    expect(expense[0].label).to.equal("Flat");
    expect(expense[0].detail).to.equal("Rent");
  });
});
