import {
  ReconciliationRepository,
  SuggestedMatchLink,
} from "../repositories/ReconciliationRepository";
import { ForecastRepository } from "../repositories/ForecastRepository";
import { TransactionRepository } from "../repositories/TransactionRepository";
import {
  MonthlyReconciliation,
  ForecastItemWithMatch,
  TransactionWithMatch,
  MatchSuggestion,
  PastCharge,
  ReconciliationMatch,
  CategoryForecastAggregation,
  SubcategoryBreakdown,
  rowOccurrenceKey,
  OccurrenceLink,
} from "../models/Reconciliation";
import { CategoryService } from "./CategoryService";
import { matchEvidence, scoreMatch } from "./matchScore";
import { flagBulkAcceptable, MIN_SUGGESTION_CONFIDENCE } from "./suggestedMatches";
import {
  findForecastStart,
  ForecastStartSuggestion,
  StartRecord,
} from "./forecastStart";
import { addMonths, getCurrentMonth } from "../utils/dateUtils";
import { lastPaidDates } from "../utils/overduePlanItems";
import { sqliteErrorCode } from "../utils/sqliteErrors";
import { hasAnchorMonth } from "../utils/forecastApplicability";
import { AppError } from "../errors/AppError";

// Enough to see when and how an item was paid without the row outgrowing the table.
export const PAST_CHARGES_SHOWN = 3;

export interface MovedMatchForecast {
  forecastItemId: number;
  category: string;
  notes?: string;
  title?: string | null;
  matchNotes?: string;
  forecastMonth?: string;
  occurrenceMonth?: string;
}

export interface CreateMatchResult {
  match: ReconciliationMatch;
  movedFrom: MovedMatchForecast | null;
}

interface ScoredCandidate {
  transaction: TransactionWithMatch;
  confidence: number;
  reasons: string[];
}

export type AvailableMatchType = "forecast" | "transaction";

export interface AvailableTransaction {
  transaction_id: number;
  date: string;
  description: string;
  amount: number;
  category: string;
  confidence: number;
}

export interface AvailableForecast {
  forecast_id: number;
  delayed_from?: string;
  category: string;
  forecasted_amount: number;
  frequency: ForecastItemWithMatch["frequency"];
  notes?: string;
  matched_date?: string;
  matched_amount?: number;
  confidence: number;
}

const byConfidence = (a: { confidence: number }, b: { confidence: number }) => b.confidence - a.confidence;
const byAmount = (a: { forecasted_amount: number }, b: { forecasted_amount: number }) =>
  Math.abs(b.forecasted_amount) - Math.abs(a.forecasted_amount);
const byTransactionAmount = (a: { amount: number }, b: { amount: number }) => Math.abs(b.amount) - Math.abs(a.amount);

function findForecast(reconciliation: MonthlyReconciliation, forecastId: number): ForecastItemWithMatch | undefined {
  return [...reconciliation.unmatched_forecasts, ...reconciliation.forecast_items].find((f) => f.forecast_id === forecastId);
}

function findTransaction(reconciliation: MonthlyReconciliation, transactionId: number): TransactionWithMatch | undefined {
  return [...reconciliation.unmatched_transactions, ...reconciliation.transactions].find((t) => t.transaction_id === transactionId);
}

// Find match also reaches a Skip Needs Review account's rows, which sit with the reviewed ones (#2686).
function matchableTransactions(reconciliation: MonthlyReconciliation): TransactionWithMatch[] {
  return [...reconciliation.unmatched_transactions, ...reconciliation.reviewed_transactions.filter((t) => t.account_auto_reconcile)];
}

/** Service responsible for managing matches between forecasts and transactions */
export class MatchingService {
  private reconciliationRepo: ReconciliationRepository;
  private forecastRepo: ForecastRepository;
  private transactionRepo: TransactionRepository;
  private categoryService: CategoryService;

  constructor(
    reconciliationRepo: ReconciliationRepository,
    forecastRepo: ForecastRepository,
    transactionRepo: TransactionRepository,
    categoryService: CategoryService,
  ) {
    this.reconciliationRepo = reconciliationRepo;
    this.forecastRepo = forecastRepo;
    this.transactionRepo = transactionRepo;
    this.categoryService = categoryService;
  }

  async getPastCharges(
    reconciliation: Pick<MonthlyReconciliation, "month"> & {
      unmatched_forecasts: Pick<ForecastItemWithMatch, "forecast_id">[];
    },
  ): Promise<Map<number, PastCharge[]>> {
    const ids = [...new Set(reconciliation.unmatched_forecasts.map((f) => f.forecast_id))];
    return this.reconciliationRepo.getPastMatchedCharges(ids, reconciliation.month, PAST_CHARGES_SHOWN);
  }

  /** The day each plan item's latest match this month or earlier landed on: a loan's payment day (#2472) */
  async getLastPaidDates(forecastIds: number[], today: string): Promise<Map<number, string>> {
    const charges = await this.reconciliationRepo.getPastMatchedCharges(forecastIds, addMonths(today.slice(0, 7), 1), 1);
    return lastPaidDates(charges);
  }

  /** The Find Match dialog's candidates in a browsed month, ranked by scoreMatch against the source item (#1634) */
  async rankAvailableMatches(
    browsed: MonthlyReconciliation,
    source: MonthlyReconciliation,
    type: AvailableMatchType,
    itemId: number,
  ): Promise<AvailableTransaction[] | AvailableForecast[]> {
    return type === "forecast"
      ? this.rankTransactionsFor(browsed, findForecast(source, itemId))
      : this.rankForecastsFor(browsed, findTransaction(source, itemId));
  }

  private async rankTransactionsFor(
    browsed: MonthlyReconciliation,
    forecast: ForecastItemWithMatch | undefined,
  ): Promise<AvailableTransaction[]> {
    const descendants = forecast ? await this.categoryService.getAllDescendantCategoryNames(forecast.category) : [];
    return matchableTransactions(browsed)
      .map((t) => ({
        transaction_id: t.transaction_id,
        date: t.date,
        description: t.description,
        amount: t.amount,
        category: t.category,
        confidence: forecast ? scoreMatch(forecast, t, descendants).confidence : 0,
      }))
      .sort(byTransactionAmount)
      .sort(byConfidence);
  }

  // Unmatched forecasts first, then ones already matched this month (the dialog warns on those).
  private async rankForecastsFor(
    browsed: MonthlyReconciliation,
    transaction: TransactionWithMatch | undefined,
  ): Promise<AvailableForecast[]> {
    const descendantsOf = this.descendantLookup();
    const confidenceOf = async (f: ForecastItemWithMatch) =>
      transaction ? scoreMatch(f, transaction, await descendantsOf(f.category)).confidence : 0;
    const unmatched = await Promise.all(
      browsed.unmatched_forecasts.map(async (f) => ({
        forecast_id: f.forecast_id,
        delayed_from: f.delayed_from,
        category: f.category,
        forecasted_amount: f.forecasted_amount,
        frequency: f.frequency,
        notes: f.notes,
        title: f.title,
        confidence: await confidenceOf(f),
      })),
    );
    const alreadyMatched = await Promise.all(
      browsed.forecast_items
        .filter((f) => f.is_matched && f.forecast_type !== "category" && !f.delayed_from)
        .map(async (f) => ({
          forecast_id: f.forecast_id,
          category: f.category,
          forecasted_amount: f.forecasted_amount,
          frequency: f.frequency,
          notes: f.notes,
          title: f.title,
          matched_date: f.transaction_date,
          matched_amount: f.actual_amount,
          confidence: await confidenceOf(f),
        })),
    );
    const ranked = (items: AvailableForecast[]) => items.sort(byAmount).sort(byConfidence);
    return [...ranked(unmatched), ...ranked(alreadyMatched)];
  }

  private descendantLookup(): (category: string) => Promise<string[]> {
    const cache = new Map<string, Promise<string[]>>();
    return (category) => {
      if (!cache.has(category)) cache.set(category, this.categoryService.getAllDescendantCategoryNames(category));
      return cache.get(category)!;
    };
  }

  /** Every scored forecast-transaction pair, best first */
  async generateMatchSuggestions(
    reconciliation: MonthlyReconciliation,
  ): Promise<MatchSuggestion[]> {
    return this.suggest(reconciliation, false);
  }

  /** Only what Needs Review renders: each forecast's top candidates (ties kept) at or above the display floor; a count-only caller skips the evidence */
  async generateShownSuggestions(
    reconciliation: MonthlyReconciliation,
    { withEvidence = true }: { withEvidence?: boolean } = {},
  ): Promise<MatchSuggestion[]> {
    return this.suggest(reconciliation, true, withEvidence);
  }

  private async suggest(
    reconciliation: MonthlyReconciliation,
    shownOnly: boolean,
    withEvidence = false,
  ): Promise<MatchSuggestion[]> {
    const suggestions: MatchSuggestion[] = [];

    // Build Sets of already-matched IDs to prevent duplicate matches
    const matchedForecastKeys = new Set(
      reconciliation.forecast_items
        .filter((f) => f.is_matched)
        .map(rowOccurrenceKey),
    );
    const matchedTransactionIds = new Set(
      reconciliation.transactions
        .filter((t) => t.is_matched)
        .map((t) => t.transaction_id),
    );

    // Build a cache of descendant categories for each forecast category
    const forecastCategoryDescendantsMap = new Map<string, string[]>();
    for (const forecast of reconciliation.unmatched_forecasts) {
      if (!forecastCategoryDescendantsMap.has(forecast.category)) {
        const descendants =
          await this.categoryService.getAllDescendantCategoryNames(
            forecast.category,
          );
        forecastCategoryDescendantsMap.set(forecast.category, descendants);
      }
    }

    // For each unmatched forecast, find potential transaction matches
    for (const forecast of reconciliation.unmatched_forecasts) {
      // Skip if this forecast is already matched (duplicate prevention)
      if (matchedForecastKeys.has(rowOccurrenceKey(forecast))) continue;

      const forecastDescendants =
        forecastCategoryDescendantsMap.get(forecast.category) || [];
      let kept: ScoredCandidate[] = [];
      let bestConfidence = shownOnly ? MIN_SUGGESTION_CONFIDENCE : 1;

      for (const transaction of reconciliation.unmatched_transactions) {
        // Skip if this transaction is already matched (duplicate prevention)
        if (matchedTransactionIds.has(transaction.transaction_id)) continue;

        const { confidence, reasons } = scoreMatch(
          forecast,
          transaction,
          forecastDescendants,
        );
        // 0% is an invalid match; shown-only also drops everything but the top tier
        if (confidence < bestConfidence || confidence <= 0) continue;
        if (shownOnly && confidence > bestConfidence) kept = [];
        if (shownOnly) bestConfidence = confidence;
        kept.push({ transaction, confidence, reasons });
      }

      for (const { transaction, confidence, reasons } of kept) {
        suggestions.push({
          forecast_item_id: forecast.forecast_id,
          occurrence_month: forecast.occurrence_month,
          transaction_id: transaction.transaction_id,
          confidence,
          reason: reasons.join(", "),
          forecast_category: forecast.category,
          forecast_amount: forecast.forecasted_amount,
          transaction_date: transaction.date,
          transaction_description: transaction.description,
          transaction_amount: transaction.amount,
          amount_difference: Math.abs(
            transaction.amount - forecast.forecasted_amount,
          ),
          ...(withEvidence && { evidence: matchEvidence(forecast, transaction) }),
        });
      }
    }

    suggestions.sort((a, b) => b.confidence - a.confidence);

    return flagBulkAcceptable(suggestions);
  }

  /** A new forecast's start: the oldest month its charge has recurred in, with those charges as evidence (#533) */
  async suggestForecastStart(
    record: StartRecord & { forecast_type?: string },
    anchorMonth: string = getCurrentMonth(),
  ): Promise<ForecastStartSuggestion> {
    if (record.forecast_type === "category" || !record.amount) {
      return { startMonth: anchorMonth, evidence: [] };
    }
    const [history, categoryDescendants] = await Promise.all([
      this.transactionRepo.getSameSignHistory(record.amount > 0 ? 1 : -1, anchorMonth),
      this.categoryService.getAllDescendantCategoryNames(record.category),
    ]);
    return findForecastStart(record, history, { anchorMonth, categoryDescendants });
  }

  /** Create a manual match between a forecast and transaction */
  async createMatch(
    forecastItemId: number,
    transactionId: number,
    notes?: string,
    updateForecastMonth?: boolean,
    forecastMonth?: string,
    updateAccountType?: boolean,
    occurrenceMonth?: string,
    replaceExisting = false,
  ): Promise<CreateMatchResult> {
    const previousMatches = (
      await this.reconciliationRepo.getMatchesByTransaction(transactionId)
    ).filter((match) => match.forecast_item_id !== forecastItemId);

    // If updateForecastMonth is true, update the forecast's target_month to match the transaction
    if (updateForecastMonth) {
      const transaction = await this.transactionRepo.getById(transactionId);
      if (transaction) {
        const transactionMonth = transaction.date.substring(0, 7); // Extract YYYY-MM
        const forecast = await this.forecastRepo.getById(forecastItemId);
        if (
          forecast &&
          hasAnchorMonth(forecast)
        ) {
          // Update the forecast's target_month
          await this.forecastRepo.update(
            forecastItemId,
            forecast.category,
            forecast.amount,
            forecast.frequency,
            forecast.notes,
            transactionMonth,
            forecast.scenario_id,
            forecast.forecast_type,
            forecast.account_type,
          );
        }
      }
    }

    // If updateAccountType is true, update the forecast's account_type to match the transaction
    if (updateAccountType) {
      const transaction = await this.transactionRepo.getById(transactionId);
      const forecast = await this.forecastRepo.getById(forecastItemId);
      if (transaction && forecast && transaction.account_type) {
        const newAccountType = transaction.account_type.toLowerCase() as
          | "cash"
          | "credit"
          | "investment";
        await this.forecastRepo.update(
          forecastItemId,
          forecast.category,
          forecast.amount,
          forecast.frequency,
          forecast.notes,
          forecast.target_month,
          forecast.scenario_id,
          forecast.forecast_type,
          newAccountType,
        );
      }
    }

    const settledOccurrence = await this.settledOccurrence(transactionId, occurrenceMonth, forecastMonth);
    const match = await this.reconciliationRepo
      .replaceMatchesForTransaction(
        forecastItemId,
        transactionId,
        "manual",
        undefined,
        notes,
        forecastMonth,
        settledOccurrence,
        replaceExisting,
      )
      .catch((err) => this.rethrowDeletedRow(err, transactionId));

    return {
      match,
      movedFrom: previousMatches.length
        ? await this.describeMovedMatch(previousMatches[0])
        : null,
    };
  }

  /** Transactions a new link would join on the occurrence createMatch settles, so the user can replace them (#2681) */
  async existingOccurrenceLinks(
    forecastItemId: number,
    transactionId: number,
    occurrenceMonth?: string,
    forecastMonth?: string,
  ): Promise<OccurrenceLink[]> {
    const occurrence = await this.settledOccurrence(transactionId, occurrenceMonth, forecastMonth);
    if (!occurrence) return [];
    return this.reconciliationRepo.getOccurrenceLinks(forecastItemId, occurrence, transactionId);
  }

  private async settledOccurrence(
    transactionId: number,
    occurrenceMonth?: string,
    forecastMonth?: string,
  ): Promise<string | undefined> {
    return occurrenceMonth ?? forecastMonth ?? (await this.transactionRepo.getById(transactionId))?.date.substring(0, 7);
  }

  // Another household member can delete either side while the page is open.
  private async rethrowDeletedRow(err: unknown, transactionId: number): Promise<never> {
    if (sqliteErrorCode(err) !== "SQLITE_CONSTRAINT_FOREIGNKEY") throw err;
    const gone = (await this.transactionRepo.getById(transactionId)) ? "forecast" : "transaction";
    throw new AppError(404, `That ${gone} was deleted. Refresh the page to see the current list.`, "NOT_FOUND");
  }

  private async describeMovedMatch(
    match: ReconciliationMatch,
  ): Promise<MovedMatchForecast> {
    const forecast = await this.forecastRepo.getById(match.forecast_item_id);
    return {
      forecastItemId: match.forecast_item_id,
      category: forecast?.category ?? "",
      notes: forecast?.notes ?? undefined,
      title: forecast?.title ?? undefined,
      matchNotes: match.notes ?? undefined,
      forecastMonth: match.forecast_month ?? undefined,
      occurrenceMonth: match.occurrence_month ?? undefined,
    };
  }

  async createSuggestedMatches(links: SuggestedMatchLink[]): Promise<number[]> {
    return this.reconciliationRepo.createSuggestedMatches(links);
  }

  async removeSuggestedMatches(matchIds: number[]): Promise<number> {
    return this.reconciliationRepo.deleteSuggestedMatches(matchIds);
  }

  /** Remove a match by ID */
  async removeMatch(matchId: number): Promise<void> {
    await this.reconciliationRepo.deleteMatch(matchId);
  }

  /** The category and its descendants, less any subtree a nearer budget holds (#2556) */
  async categoriesCoveredBy(category: string, budgetCategories: string[] = []): Promise<Set<string>> {
    const covered = new Set(await this.categoryService.getAllDescendantCategoryNames(category));
    const nearer = budgetCategories.filter((name) => name !== category && covered.has(name));
    for (const name of nearer) {
      for (const held of await this.categoryService.getAllDescendantCategoryNames(name)) covered.delete(held);
    }
    return covered;
  }

  /** The charges a category budget covers; budgetCategories are the month's budgets in effect, so the nearest one wins */
  async aggregateCategoryForecastTransactions(
    categoryForecast: ForecastItemWithMatch,
    allTransactions: TransactionWithMatch[],
    budgetCategories: string[] = [],
  ): Promise<CategoryForecastAggregation> {
    const covered = await this.categoriesCoveredBy(categoryForecast.category, budgetCategories);
    const categoryTransactions = allTransactions.filter((t) => covered.has(t.category));

    // Group by subcategory for breakdown
    const subcategoryMap = new Map<string, TransactionWithMatch[]>();
    for (const txn of categoryTransactions) {
      const list = subcategoryMap.get(txn.category) || [];
      list.push(txn);
      subcategoryMap.set(txn.category, list);
    }

    const subcategoryBreakdown: SubcategoryBreakdown[] = [];
    for (const [category, transactions] of subcategoryMap) {
      subcategoryBreakdown.push({
        category,
        transactions,
        total: transactions.reduce((sum, t) => sum + t.amount, 0),
      });
    }

    // Calculate aggregate total
    const actualTotal = categoryTransactions.reduce(
      (sum, t) => sum + t.amount,
      0,
    );

    // Calculate variance
    const variance = actualTotal - categoryForecast.forecasted_amount;
    const variancePercent =
      categoryForecast.forecasted_amount !== 0
        ? (variance / Math.abs(categoryForecast.forecasted_amount)) * 100
        : 0;

    return {
      forecast: categoryForecast,
      transactions: categoryTransactions,
      forecastAmount: categoryForecast.forecasted_amount,
      actualTotal,
      variance,
      variancePercent,
      transactionCount: categoryTransactions.length,
      subcategoryBreakdown,
    };
  }
}
