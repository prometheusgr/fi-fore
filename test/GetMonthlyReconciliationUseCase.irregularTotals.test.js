const { expect } = require("chai");
const {
  GetMonthlyReconciliationUseCase,
} = require("../dist/application/usecases/GetMonthlyReconciliationUseCase");

// A quarterly or yearly item is listed only in its month, at full amount; the month's totals must say the same (#1534).
describe("GetMonthlyReconciliationUseCase - quarterly and yearly totals", () => {
  const month = "2026-04";
  const item = (id, category, amount, frequency) => ({ id, category, amount, frequency, target_month: month, account_type: "cash" });
  const forecast = {
    month,
    income: { total: 0, items: [] },
    expenses: {
      total: -1500,
      items: [item(1, "Insurance", -900, "quarterly"), item(2, "Property tax", -600, "yearly")],
    },
    netForecast: -1500,
  };

  const useCase = new GetMonthlyReconciliationUseCase(
    {
      getMonthlyForecast: async () => forecast,
      getDelaysFromMonth: async () => [],
      getDelayedInOccurrences: async () => [],
      getCancellationsForMonth: async () => [],
    },
    { getMonthlyData: async () => ({ transactions: [] }), getById: async () => null },
    { getMatchesByMonth: async () => [], getMatchesToOtherMonthsForTransactionsIn: async () => [] },
    { aggregateCategoryForecastTransactions: async () => [] },
    { getCategoryTree: async () => [] },
  );

  it("sums the items at their full amount, not a third or a twelfth", async () => {
    const reconciliation = await useCase.execute(month, ["cash"]);

    expect(reconciliation.summary.total_forecasted_expenses).to.equal(-1500);
    expect(reconciliation.summary.net_forecasted).to.equal(-1500);
    expect(reconciliation.forecast_items.map((f) => f.forecasted_amount)).to.deep.equal([-900, -600]);
  });
});
