const { expect } = require("chai");
const {
  GetMonthlyReconciliationUseCase,
} = require("../dist/application/usecases/GetMonthlyReconciliationUseCase");

/** Charges already has the month's forecast; reconciliation must not build it again (#636). */
describe("GetMonthlyReconciliationUseCase - supplied forecast", () => {
  const month = "2025-03";
  const suppliedForecast = {
    month,
    income: {
      total: 5000,
      items: [
        {
          id: 1,
          category: "Income",
          amount: 5000,
          frequency: "monthly",
          account_type: "cash",
        },
      ],
    },
    expenses: {
      total: -2000,
      items: [
        {
          id: 2,
          category: "Rent",
          amount: -2000,
          frequency: "monthly",
          account_type: "cash",
        },
      ],
    },
    netForecast: 3000,
  };

  const buildUseCase = (forecastService) =>
    new GetMonthlyReconciliationUseCase(
      forecastService,
      {
        getMonthlyData: async () => ({ transactions: [] }),
        getById: async () => null,
      },
      { getMatchesByMonth: async () => [], getMatchesToOtherMonthsForTransactionsIn: async () => [] },
      { aggregateCategoryForecastTransactions: async () => [] },
      {
        getCategoryTree: async () => [
          { id: 1, name: "Income", parent_id: null, children: [] },
        ],
      },
    );

  it("counts the supplied forecast instead of loading it again", async () => {
    const useCase = buildUseCase({
      getMonthlyForecast: async () => {
        throw new Error("the forecast must not be computed again");
      },
      getDelaysFromMonth: async () => [],
      getDelayedInOccurrences: async () => [],
      getCancellationsForMonth: async () => [],
    });

    const reconciliation = await useCase.execute(
      month,
      ["cash"],
      suppliedForecast,
    );

    expect(reconciliation.summary.total_forecasted_income).to.equal(5000);
    expect(reconciliation.summary.total_forecasted_expenses).to.equal(-2000);
  });
});
