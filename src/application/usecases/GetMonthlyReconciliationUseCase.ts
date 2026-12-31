import { ForecastService } from "../../services/ForecastService";
import { TransactionRepository } from "../../repositories/TransactionRepository";
import { ReconciliationRepository } from "../../repositories/ReconciliationRepository";
import { MatchingService } from "../../services/MatchingService";
import { CategoryService } from "../../services/CategoryService";
import { ForecastRepository } from "../../repositories/ForecastRepository";
import {
  CategoryForecastAggregation,
  ForecastItemWithMatch,
  MonthlyReconciliation,
  TransactionWithMatch,
  TransferSuggestion,
  isDelayedOrCancelled,
  occurrenceKey,
} from "../../models/Reconciliation";
import { ForecastItem, MonthlyForecast } from "../../models/Forecast";
import { Transaction } from "../../models/Transaction";
import { TransferService } from "../../services/TransferService";
import { buildIncomeCategorySet } from "../../utils/CategoryClassificationUtils";
import { DEFAULT_ACCOUNT_TYPES } from "../../models/Account";
import {
  ForecastMatch,
  OccurrenceStatus,
  TransactionMatch,
  forecastOccurrences,
  forecastsInScope,
  inAccountTypes,
  mapCategoryPaths,
  markCoveredByCategoryForecasts,
  needsReview,
  splitTransfers,
  summarize,
  withForecastMatch,
  withTransactionMatch,
} from "./monthlyReconciliationSteps";

/** Use Case for retrieving monthly reconciliation data */
export class GetMonthlyReconciliationUseCase {
  constructor(
    private forecastService: ForecastService,
    private transactionRepo: TransactionRepository,
    private reconciliationRepo: ReconciliationRepository,
    private matchingService: MatchingService,
    private categoryService: CategoryService,
    private forecastRepo?: ForecastRepository,
    private transferService?: TransferService,
  ) {}

  /** Suggestions with a leg dated in the month, so each shows where the user is looking. */
  private async getTransferSuggestions(month: string): Promise<TransferSuggestion[]> {
    return (await this.transferService?.getSuggestions(month)) ?? [];
  }

  async execute(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    suppliedForecast?: MonthlyForecast,
  ): Promise<MonthlyReconciliation> {
    const monthlyForecast = suppliedForecast ?? (await this.forecastService.getMonthlyForecast(month));
    const forecasts = forecastsInScope(monthlyForecast, accountTypes);
    const delayedIn = (await this.forecastService.getDelayedInOccurrences(month)).filter(({ item }) =>
      inAccountTypes(accountTypes, item.account_type),
    );
    const { transactions, transferTransactions } = splitTransfers(
      (await this.transactionRepo.getMonthlyData(month)).transactions.filter((t) =>
        inAccountTypes(accountTypes, t.account_type?.toLowerCase()),
      ),
    );
    const transferSuggestions = await this.getTransferSuggestions(month);
    const status = await this.loadOccurrenceStatus(month);
    const { forecastMatches, transactionMatches } = await this.loadMatches(month, forecasts, transactions);

    const forecastItems = forecastOccurrences(month, forecasts, delayedIn).map((occurrence) =>
      withForecastMatch(
        occurrence,
        forecastMatches.get(occurrenceKey(occurrence.forecast.id, occurrence.occurrenceMonth)),
        status,
      ),
    );
    const transactionItems = transactions.map((t) => withTransactionMatch(t, transactionMatches.get(t.id)));
    const categoryAggregations = await this.aggregateCategoryForecasts(forecastItems, transactionItems);
    markCoveredByCategoryForecasts(transactionItems, categoryAggregations);

    const categoryTree = await this.categoryService.getCategoryTree();
    return {
      month,
      summary: summarize(month, forecastItems, transactionItems, buildIncomeCategorySet(categoryTree)),
      forecast_items: forecastItems,
      transactions: transactionItems,
      ...needsReview(forecastItems, transactionItems, mapCategoryPaths(categoryTree)),
      transfer_transactions: transferTransactions,
      transfer_suggestions: transferSuggestions,
      category_forecast_aggregations: categoryAggregations,
    };
  }

  private async loadOccurrenceStatus(month: string): Promise<OccurrenceStatus> {
    const delays = await this.forecastService.getDelaysFromMonth(month);
    const cancellations = await this.forecastService.getCancellationsForMonth(month);
    const reviewed = (await this.forecastRepo?.getReviewedOccurrencesForMonth(month)) ?? [];
    return {
      delayedTo: new Map(delays.map((d) => [d.forecast_id, d.to_month])),
      cancelledIds: new Set(cancellations.map((c) => c.forecast_id)),
      reviewedKeys: new Set(reviewed.map(({ forecastId, occurrenceMonth }) => occurrenceKey(forecastId, occurrenceMonth))),
    };
  }

  private async loadMatches(
    month: string,
    forecasts: ForecastItem[],
    transactions: Transaction[],
  ): Promise<{ forecastMatches: Map<string, ForecastMatch>; transactionMatches: Map<number, TransactionMatch> }> {
    const forecastMatches = new Map<string, ForecastMatch>();
    const transactionMatches = new Map<number, TransactionMatch>();

    for (const match of await this.reconciliationRepo.getMatchesByMonth(month)) {
      const forecast =
        (this.forecastRepo && (await this.forecastRepo.getById(match.forecast_item_id))) ||
        forecasts.find((f) => f.id === match.forecast_item_id);
      let transaction = transactions.find((t) => t.id === match.transaction_id);
      if (!transaction && this.forecastRepo) {
        transaction = (await this.transactionRepo.getById(match.transaction_id)) || undefined;
      }
      if (!forecast || !transaction) continue;
      forecastMatches.set(occurrenceKey(match.forecast_item_id, match.occurrence_month ?? month), {
        transaction,
        matchId: match.id,
        matchType: match.match_type,
      });
      transactionMatches.set(match.transaction_id, {
        forecast,
        matchId: match.id,
        matchType: match.match_type,
        matchConfidence: match.match_confidence || undefined,
      });
    }

    for (const match of await this.reconciliationRepo.getMatchesToOtherMonthsForTransactionsIn(month)) {
      if (transactionMatches.has(match.transaction_id)) continue;
      const forecast = await this.forecastRepo?.getById(match.forecast_item_id);
      if (!forecast) continue;
      transactionMatches.set(match.transaction_id, {
        forecast,
        matchId: match.id,
        matchType: match.match_type,
        matchConfidence: match.match_confidence || undefined,
        forecastMonth: match.forecast_month ?? undefined,
      });
    }

    return { forecastMatches, transactionMatches };
  }

  // A delayed or cancelled budget covers nothing this month.
  private aggregateCategoryForecasts(
    forecasts: ForecastItemWithMatch[],
    transactions: TransactionWithMatch[],
  ): Promise<CategoryForecastAggregation[]> {
    const budgets = forecasts.filter((f) => f.forecast_type === "category" && !isDelayedOrCancelled(f));
    const budgetCategories = budgets.map((f) => f.category);
    return Promise.all(
      budgets.map((f) => this.matchingService.aggregateCategoryForecastTransactions(f, transactions, budgetCategories)),
    );
  }
}
