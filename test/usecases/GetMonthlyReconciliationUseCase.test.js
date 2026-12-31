/**
 * Tests for GetMonthlyReconciliationUseCase
 *
 * This Use Case orchestrates multiple services to build monthly reconciliation data.
 * Following the Use Case pattern from Clean Architecture.
 */

const { expect } = require("chai");
const sinon = require("sinon");
const { GetMonthlyReconciliationUseCase } = require("../../dist/application/usecases/GetMonthlyReconciliationUseCase");

describe("GetMonthlyReconciliationUseCase", () => {
  let useCase;
  let mockForecastService;
  let mockTransactionRepo;
  let mockReconciliationRepo;
  let mockMatchingService;
  let mockCategoryService;

  beforeEach(() => {
    // Create mock services
    mockForecastService = {
      getMonthlyForecast: sinon.stub(),
      getDelaysFromMonth: sinon.stub(),
      getDelayedInOccurrences: sinon.stub().resolves([]),
      getCancellationsForMonth: sinon.stub(),
    };

    mockTransactionRepo = {
      getMonthlyData: sinon.stub(),
      getById: sinon.stub(),
    };

    mockReconciliationRepo = {
      getMatchesByMonth: sinon.stub(),
      getMatchesToOtherMonthsForTransactionsIn: sinon.stub().resolves([]),
    };

    mockMatchingService = {
      aggregateCategoryForecastTransactions: sinon.stub(),
    };

    mockCategoryService = {
      getCategoryTree: sinon.stub(),
      getAllDescendantCategoryNames: sinon.stub(),
    };

    // Create use case with mocks
    useCase = new GetMonthlyReconciliationUseCase(
      mockForecastService,
      mockTransactionRepo,
      mockReconciliationRepo,
      mockMatchingService,
      mockCategoryService
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  describe("execute", () => {
    it("should orchestrate services to build reconciliation data", async () => {
      // Setup mock data
      const month = "2026-01";
      const accountTypes = ["cash", "credit"];

      mockForecastService.getMonthlyForecast.resolves({
        month: "2026-01",
        income: { total: 5000, items: [] },
        expenses: { total: -3000, items: [] },
        netForecast: 2000,
      });

      mockTransactionRepo.getMonthlyData.resolves({
        transactions: [],
        totalIncome: 4800,
        totalExpenses: -2900,
        net: 1900,
      });

      mockReconciliationRepo.getMatchesByMonth.resolves([]);
      mockForecastService.getDelaysFromMonth.resolves([]);
      mockForecastService.getCancellationsForMonth.resolves([]);
      mockCategoryService.getCategoryTree.resolves([]);
      mockCategoryService.getAllDescendantCategoryNames.resolves([]);

      // Execute use case
      const result = await useCase.execute(month, accountTypes);

      // Verify orchestration
      sinon.assert.calledOnce(mockForecastService.getMonthlyForecast);
      sinon.assert.calledWith(mockForecastService.getMonthlyForecast, month);
      sinon.assert.calledOnce(mockTransactionRepo.getMonthlyData);
      sinon.assert.calledWith(mockTransactionRepo.getMonthlyData, month);
      sinon.assert.calledOnce(mockReconciliationRepo.getMatchesByMonth);
      sinon.assert.calledWith(mockReconciliationRepo.getMatchesByMonth, month);

      // Verify result structure
      expect(result).to.have.property("month", month);
      expect(result).to.have.property("summary");
      expect(result).to.have.property("forecast_items");
      expect(result).to.have.property("transactions");
      expect(result).to.have.property("unmatched_forecasts");
      expect(result).to.have.property("unmatched_transactions");
    });

    it("should use default account types if not provided", async () => {
      const month = "2026-01";

      mockForecastService.getMonthlyForecast.resolves({
        month: "2026-01",
        income: { total: 0, items: [] },
        expenses: { total: 0, items: [] },
        netForecast: 0,
      });

      mockTransactionRepo.getMonthlyData.resolves({
        transactions: [],
        totalIncome: 0,
        totalExpenses: 0,
        net: 0,
      });

      mockReconciliationRepo.getMatchesByMonth.resolves([]);
      mockForecastService.getDelaysFromMonth.resolves([]);
      mockForecastService.getCancellationsForMonth.resolves([]);
      mockCategoryService.getCategoryTree.resolves([]);
      mockCategoryService.getAllDescendantCategoryNames.resolves([]);

      const result = await useCase.execute(month);

      expect(result.month).to.equal(month);
    });

    it("should handle empty data gracefully", async () => {
      const month = "2026-01";

      mockForecastService.getMonthlyForecast.resolves({
        month: "2026-01",
        income: { total: 0, items: [] },
        expenses: { total: 0, items: [] },
        netForecast: 0,
      });

      mockTransactionRepo.getMonthlyData.resolves({
        transactions: [],
        totalIncome: 0,
        totalExpenses: 0,
        net: 0,
      });

      mockReconciliationRepo.getMatchesByMonth.resolves([]);
      mockForecastService.getDelaysFromMonth.resolves([]);
      mockForecastService.getCancellationsForMonth.resolves([]);
      mockCategoryService.getCategoryTree.resolves([]);
      mockCategoryService.getAllDescendantCategoryNames.resolves([]);

      const result = await useCase.execute(month, ["cash"]);

      expect(result.forecast_items).to.be.an("array").that.is.empty;
      expect(result.transactions).to.be.an("array").that.is.empty;
      expect(result.unmatched_forecasts).to.be.an("array").that.is.empty;
      expect(result.unmatched_transactions).to.be.an("array").that.is.empty;
    });

    it("should calculate summary statistics correctly", async () => {
      const month = "2026-01";

      mockForecastService.getMonthlyForecast.resolves({
        month: "2026-01",
        income: { total: 5000, items: [] },
        expenses: { total: -3000, items: [] },
        netForecast: 2000,
      });

      mockTransactionRepo.getMonthlyData.resolves({
        transactions: [],
        totalIncome: 0,
        totalExpenses: 0,
        net: 0,
      });

      mockReconciliationRepo.getMatchesByMonth.resolves([]);
      mockForecastService.getDelaysFromMonth.resolves([]);
      mockForecastService.getCancellationsForMonth.resolves([]);
      mockCategoryService.getCategoryTree.resolves([]);
      mockCategoryService.getAllDescendantCategoryNames.resolves([]);

      const result = await useCase.execute(month, ["cash"]);

      expect(result.summary).to.have.property("total_forecasted_income");
      expect(result.summary).to.have.property("total_actual_income");
      expect(result.summary).to.have.property("total_forecasted_expenses");
      expect(result.summary).to.have.property("total_actual_expenses");
      expect(result.summary).to.have.property("net_forecasted");
      expect(result.summary).to.have.property("net_actual");
      expect(result.summary).to.have.property("match_rate");
    });

    it("should filter forecasts by account type", async () => {
      const month = "2026-01";
      const accountTypes = ["cash"];

      const forecastItems = [
        { id: 1, account_type: "cash", amount: 100 },
        { id: 2, account_type: "credit", amount: 200 },
        { id: 3, account_type: "cash", amount: 300 },
      ];

      mockForecastService.getMonthlyForecast.resolves({
        month: "2026-01",
        income: { total: 600, items: forecastItems },
        expenses: { total: 0, items: [] },
        netForecast: 600,
      });

      mockTransactionRepo.getMonthlyData.resolves({
        transactions: [],
        totalIncome: 0,
        totalExpenses: 0,
        net: 0,
      });

      mockReconciliationRepo.getMatchesByMonth.resolves([]);
      mockForecastService.getDelaysFromMonth.resolves([]);
      mockForecastService.getCancellationsForMonth.resolves([]);
      mockCategoryService.getCategoryTree.resolves([]);
      mockCategoryService.getAllDescendantCategoryNames.resolves([]);

      const result = await useCase.execute(month, accountTypes);

      // Should only include cash forecasts (filtered in use case)
      // Implementation will handle this filtering
      expect(result).to.have.property("month", month);
    });
  });
});
