import {
  MonthlyReconciliation,
  ForecastItemWithMatch,
  TransactionWithMatch,
  MatchSuggestion,
  ReconciliationAccuracy,
  CategoryReconciliation,
  CategoryItemStatus,
  CategoryTransaction,
  CategoryForecast,
  CategoryBudget,
  countsTowardPlan,
  isActiveBudget,
  isDelayedOrCancelled,
  rowOccurrenceKey,
  occurrenceKey,
  OccurrenceLink,
} from "../models/Reconciliation";
import { ForecastOccurrence, MonthlyForecast } from "../models/Forecast";
import { CategoryWithPath } from "../models/Category";
import { CategoryService } from "./CategoryService";
import { MatchingService, CreateMatchResult, MovedMatchForecast } from "./MatchingService";
import { AccuracyService } from "./AccuracyService";
import { CategoryNoteService } from "./CategoryNoteService";
import { GetMonthlyReconciliationUseCase } from "../application/usecases/GetMonthlyReconciliationUseCase";
import { buildIncomeCategorySet, countsAsIncome, findIncomeRoot, isUncategorized } from "../utils/CategoryClassificationUtils";
import { ForecastRepository } from "../repositories/ForecastRepository";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { lastPaidDates, planItemDueDate } from "../utils/overduePlanItems";

import { AccountType, DEFAULT_ACCOUNT_TYPES } from "../models/Account";
import type { Transaction } from "../models/Transaction";
import type { TransactionStatus } from "../models/TransactionStatus";
import { planName, transactionStatuses } from "./transactionStatus";

// A row reads the same under any account filter, so its status comes from every type.
const ALL_ACCOUNT_TYPES: string[] = Object.values(AccountType);
export interface SuggestedPair {
  forecastId: number;
  occurrenceMonth: string;
  transactionId: number;
}

const pairKey = (forecastId: number, occurrenceMonth: string, transactionId: number): string =>
  `${occurrenceKey(forecastId, occurrenceMonth)}|${transactionId}`;

type CategoryStats = Pick<
  CategoryReconciliation,
  | "forecasted_total"
  | "actual_total"
  | "forecast_count"
  | "transaction_count"
  | "matched_count"
  | "open_count"
  | "open_charge_count"
>;

// match_id, not is_matched: the use case also sets is_matched on transactions under a category forecast.
function transactionStatus(
  transaction: TransactionWithMatch,
  coveredIds: Set<number>,
): CategoryItemStatus {
  if (transaction.match_id != null) return "matched";
  if (coveredIds.has(transaction.transaction_id)) return "covered";
  return transaction.reviewed || transaction.account_auto_reconcile ? "reviewed" : "open";
}

// openKeys is the use case's unmatched_forecasts: missed, not reviewed, not delayed or cancelled.
function forecastStatus(
  forecast: ForecastItemWithMatch,
  openKeys: Set<string>,
): CategoryItemStatus {
  if (forecast.is_matched) return "matched";
  if (isDelayedOrCancelled(forecast)) return "reviewed";
  if (forecast.forecast_type === "category") return "covered";
  return openKeys.has(rowOccurrenceKey(forecast)) ? "open" : "reviewed";
}

// One budget per category per month; an active occurrence wins over a delayed or cancelled one.
function budgetOf(forecasts: CategoryForecast[] | undefined): CategoryBudget | undefined {
  const budgets = (forecasts ?? []).filter((f) => f.forecast_type === "category");
  const budget = budgets.find((f) => !isDelayedOrCancelled(f)) ?? budgets[0];
  if (!budget) return undefined;
  return {
    forecast_id: budget.forecast_id,
    amount: budget.forecasted_amount,
    frequency: budget.frequency,
    delayed_to: budget.delayed_to,
    cancelled: !!budget.cancelled,
  };
}

// The nearest subcategories down each branch whose own budget is in effect; they hold their charges.
function budgetedBelow(children: CategoryReconciliation[]): string[] {
  return children.flatMap((child) =>
    child.budget && isActiveBudget(child.budget) ? [child.category] : budgetedBelow(child.children ?? []),
  );
}

function withHeldElsewhere(row: CategoryReconciliation): CategoryReconciliation {
  const held = row.budget ? budgetedBelow(row.children ?? []) : [];
  return held.length > 0 ? { ...row, budget: { ...row.budget!, held_elsewhere: held } } : row;
}

function groupByCategory<T extends { category: string }>(
  items: T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = categoryRowName(item.category);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

const UNCATEGORIZED_ROW = "Uncategorized";

function categoryRowName(category: string): string {
  return isUncategorized(category) ? UNCATEGORIZED_ROW : category;
}

function categoryStats(
  transactions: CategoryTransaction[],
  forecasts: CategoryForecast[],
): CategoryStats {
  return {
    forecasted_total: forecasts
      .filter(countsTowardPlan)
      .reduce((sum, f) => sum + f.forecasted_amount, 0),
    actual_total: transactions.reduce((sum, t) => sum + t.amount, 0),
    forecast_count: forecasts.length,
    transaction_count: transactions.length,
    matched_count: forecasts.filter((f) => f.is_matched).length,
    open_count: [...transactions, ...forecasts].filter(
      (item) => item.status === "open",
    ).length,
    open_charge_count: transactions.filter((t) => t.status === "open").length,
  };
}

type CategoryRow = Omit<CategoryReconciliation, keyof CategoryStats | "variance" | "variance_percent">;

function withStats(row: CategoryRow, stats: CategoryStats): CategoryReconciliation {
  const variance = stats.actual_total - stats.forecasted_total;
  return {
    ...row,
    ...stats,
    variance,
    variance_percent: stats.forecasted_total !== 0 ? (variance / Math.abs(stats.forecasted_total)) * 100 : 0,
  };
}

// A group heading already names the root, so its children lead and its own items get a row of their own.
function isNotYetDue(f: CategoryForecast, month: string, today: string, lastPaid: Map<number, string>): boolean {
  if (f.status !== "open") return false;
  const thisMonth = today.slice(0, 7);
  if (month !== thisMonth) return month > thisMonth;
  const dueDate = f.delayed_from ? null : planItemDueDate(month, lastPaid.get(f.forecast_id));
  return dueDate === null || dueDate >= today;
}

function markNotYetDue(
  cat: CategoryReconciliation,
  month: string,
  today: string,
  lastPaid: Map<number, string>,
): CategoryReconciliation {
  return {
    ...cat,
    forecasts: cat.forecasts?.map((f) =>
      f.status === "open" ? { ...f, not_yet_due: isNotYetDue(f, month, today, lastPaid) } : f,
    ),
    children: cat.children?.map((child) => markNotYetDue(child, month, today, lastPaid)),
  };
}

function withOwnItemsRow(root: CategoryReconciliation): CategoryReconciliation[] {
  const children = root.children ?? [];
  const own = categoryStats(root.transactions ?? [], root.forecasts ?? []);
  if (own.transaction_count === 0 && own.forecast_count === 0) return children;
  return [...children, withStats({ ...root, children: undefined }, own)];
}

function sumStats(parts: CategoryStats[]): CategoryStats {
  const total: CategoryStats = {
    forecasted_total: 0,
    actual_total: 0,
    forecast_count: 0,
    transaction_count: 0,
    matched_count: 0,
    open_count: 0,
    open_charge_count: 0,
  };
  for (const part of parts) {
    total.forecasted_total += part.forecasted_total;
    total.actual_total += part.actual_total;
    total.forecast_count += part.forecast_count;
    total.transaction_count += part.transaction_count;
    total.matched_count += part.matched_count;
    total.open_count += part.open_count;
    total.open_charge_count += part.open_charge_count;
  }
  return total;
}

/** Coordinates forecast and transaction matching; data comes from GetMonthlyReconciliationUseCase */
export class ReconciliationService {
  private getMonthlyReconciliationUseCase: GetMonthlyReconciliationUseCase;
  private categoryService: CategoryService;
  private matchingService: MatchingService;
  private accuracyService: AccuracyService;
  private categoryNoteService: CategoryNoteService;
  private forecastRepo: ForecastRepository;
  private transactionRepo: TransactionRepository;

  constructor(
    getMonthlyReconciliationUseCase: GetMonthlyReconciliationUseCase,
    categoryService: CategoryService,
    matchingService: MatchingService,
    accuracyService: AccuracyService,
    categoryNoteService: CategoryNoteService,
    forecastRepo: ForecastRepository,
    transactionRepo: TransactionRepository,
  ) {
    this.getMonthlyReconciliationUseCase = getMonthlyReconciliationUseCase;
    this.categoryService = categoryService;
    this.matchingService = matchingService;
    this.accuracyService = accuracyService;
    this.categoryNoteService = categoryNoteService;
    this.forecastRepo = forecastRepo;
    this.transactionRepo = transactionRepo;
  }

  /** Get comprehensive reconciliation data for a specific month */
  async getMonthlyReconciliation(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    /** The month's forecast, when the caller already loaded it (#636) */
    forecast?: MonthlyForecast,
  ): Promise<MonthlyReconciliation> {
    return this.getMonthlyReconciliationUseCase.execute(
      month,
      accountTypes,
      forecast,
    );
  }


  /** Generate match suggestions between unmatched forecasts and transactions */
  async generateMatchSuggestions(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    reconciliation?: MonthlyReconciliation,
  ): Promise<MatchSuggestion[]> {
    reconciliation ??= await this.getMonthlyReconciliation(month, accountTypes);
    return this.matchingService.generateMatchSuggestions(reconciliation);
  }

  /** Match suggestions Needs Review renders: the top candidates per forecast, not every pair */
  async generateShownMatchSuggestions(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    reconciliation?: MonthlyReconciliation,
    options?: { withEvidence?: boolean },
  ): Promise<MatchSuggestion[]> {
    reconciliation ??= await this.getMonthlyReconciliation(month, accountTypes);
    return this.matchingService.generateShownSuggestions(reconciliation, options);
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
    replaceExisting?: boolean,
  ): Promise<CreateMatchResult> {
    return this.matchingService.createMatch(
      forecastItemId,
      transactionId,
      notes,
      updateForecastMonth,
      forecastMonth,
      updateAccountType,
      occurrenceMonth,
      replaceExisting,
    );
  }

  /** Transactions already on the occurrence a new link would join (#2681) */
  async existingOccurrenceLinks(
    forecastItemId: number,
    transactionId: number,
    occurrenceMonth?: string,
    forecastMonth?: string,
  ): Promise<OccurrenceLink[]> {
    return this.matchingService.existingOccurrenceLinks(forecastItemId, transactionId, occurrenceMonth, forecastMonth);
  }

  /** Moves the transaction's match to this forecast; returns the forecast that lost it. */
  async matchTransactionToForecast(
    forecastItemId: number,
    transactionId: number,
  ): Promise<MovedMatchForecast | null> {
    const { movedFrom } = await this.matchingService.createMatch(
      forecastItemId,
      transactionId,
    );
    return movedFrom;
  }

  /** Accept all (#506): links the pairs the page showed that are still bulk-safe suggestions; returns the new match ids */
  async acceptSuggestedMatches(
    month: string,
    accountTypes: string[],
    shown: SuggestedPair[],
  ): Promise<number[]> {
    const shownKeys = new Set(
      shown.map((p) => pairKey(p.forecastId, p.occurrenceMonth, p.transactionId)),
    );
    const safe = (await this.generateMatchSuggestions(month, accountTypes))
      .filter((s) => s.bulk_acceptable)
      .map((s) => ({ ...s, occurrence_month: s.occurrence_month ?? month }))
      .filter((s) => shownKeys.has(pairKey(s.forecast_item_id, s.occurrence_month, s.transaction_id)));
    return this.matchingService.createSuggestedMatches(
      safe.map((s) => ({
        forecastItemId: s.forecast_item_id,
        transactionId: s.transaction_id,
        confidence: s.confidence,
        forecastMonth: month,
        occurrenceMonth: s.occurrence_month,
      })),
    );
  }

  /** Undo of Accept all: removes only matches it created that nobody re-confirmed since */
  async undoAcceptedSuggestions(matchIds: number[]): Promise<number> {
    return this.matchingService.removeSuggestedMatches(matchIds);
  }

  /** Check if forecast and transaction account types align */
  async checkAccountTypeAlignment(
    forecastItemId: number,
    transactionId: number,
  ): Promise<{
    needsAlignment: boolean;
    forecastAccountType: string;
    transactionAccountType: string;
    forecastCategory: string;
  }> {
    return this.accuracyService.checkAccountTypeAlignment(
      forecastItemId,
      transactionId,
    );
  }

  /** Check if forecast and transaction months align */
  async checkMonthAlignment(
    forecastItemId: number,
    transactionId: number,
  ): Promise<{
    needsAlignment: boolean;
    forecastMonth: string | null;
    transactionMonth: string;
    forecastFrequency: string;
    forecastCategory: string;
  }> {
    return this.accuracyService.checkMonthAlignment(
      forecastItemId,
      transactionId,
    );
  }

  /** Each listed bank row's status in Days' terms, from its month's reconciliation over every account type (#2428) */
  async transactionStatuses(rows: Pick<Transaction, "id" | "date">[]): Promise<Map<number, TransactionStatus>> {
    const statuses = new Map<number, TransactionStatus>();
    const months = [...new Set(rows.map((row) => row.date.slice(0, 7)))];
    for (const month of months) {
      for (const [id, status] of await this.monthStatuses(month)) statuses.set(id, status);
    }
    await this.linkOtherLegs(statuses, new Set(rows.map((row) => row.id)));
    return statuses;
  }

  private async monthStatuses(month: string): Promise<Map<number, TransactionStatus>> {
    const reconciliation = await this.getMonthlyReconciliation(month, ALL_ACCOUNT_TYPES);
    const suggestions = await this.generateShownMatchSuggestions(month, ALL_ACCOUNT_TYPES, reconciliation);
    return transactionStatuses({ reconciliation, suggestions, planNames: await this.otherMonthPlanNames(reconciliation) });
  }

  // A match to another month's plan item names a plan this month's list doesn't hold.
  private async otherMonthPlanNames(reconciliation: MonthlyReconciliation): Promise<Map<number, string>> {
    const listed = new Set(reconciliation.forecast_items.map((f) => f.forecast_id));
    const missing = new Set(
      reconciliation.transactions
        .filter((t) => t.match_id != null && t.forecast_id != null && !listed.has(t.forecast_id))
        .map((t) => t.forecast_id as number),
    );
    const names = new Map<number, string>();
    for (const id of missing) {
      const forecast = await this.forecastRepo.getById(id);
      if (forecast) names.set(id, planName(forecast));
    }
    return names;
  }

  private async linkOtherLegs(statuses: Map<number, TransactionStatus>, listed: Set<number>): Promise<void> {
    const legIds = [...statuses].filter(([id, s]) => s.kind === "transfer" && listed.has(id)).map(([id]) => id);
    const others = await this.transactionRepo.otherTransferLegs(legIds);
    for (const [id, otherLeg] of others) {
      const status = statuses.get(id);
      if (status?.kind === "transfer") statuses.set(id, { ...status, otherLeg });
    }
  }

  /** Remove a match */
  async removeMatch(matchId: number): Promise<void> {
    return this.matchingService.removeMatch(matchId);
  }

  /** Calculate forecast accuracy over a period of months */
  async calculateAccuracy(
    startMonth: string,
    endMonth: string,
  ): Promise<ReconciliationAccuracy> {
    return this.accuracyService.calculateAccuracy(
      startMonth,
      endMonth,
      this.getMonthlyReconciliation.bind(this),
    );
  }

  /** Expense categories for a month, rolled up from children; item status per docs/CATEGORY_VIEW_SPEC.md */
  async getCategoryReconciliation(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    reconciliation?: MonthlyReconciliation,
  ): Promise<CategoryReconciliation[]> {
    reconciliation ??= await this.getMonthlyReconciliation(month, accountTypes);
    const categoryTree = await this.categoryService.getCategoryTree();
    const incomeCategories = buildIncomeCategorySet(categoryTree);
    return this.buildCategoryReconciliation(
      month,
      reconciliation,
      categoryTree,
      (category, amount) => !countsAsIncome(category, amount, incomeCategories),
    );
  }

  /** Income categories for Days (#1354): the Income root's children, plus a row for the root's own items */
  async getIncomeCategoryReconciliation(
    month: string,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
    reconciliation?: MonthlyReconciliation,
    today?: string,
  ): Promise<CategoryReconciliation[]> {
    reconciliation ??= await this.getMonthlyReconciliation(month, accountTypes);
    const categoryTree = await this.categoryService.getCategoryTree();
    const incomeRoot = findIncomeRoot(categoryTree);
    const incomeCategories = buildIncomeCategorySet(categoryTree);
    const rows = await this.buildCategoryReconciliation(
      month,
      reconciliation,
      incomeRoot ? [incomeRoot] : [],
      (category, amount) => countsAsIncome(category, amount, incomeCategories),
    );
    // Uncategorized deposits sit outside the Income tree, so they come back grouped; list them beside its children.
    const listed = rows.flatMap((row) =>
      incomeRoot && row.category_id === incomeRoot.id ? withOwnItemsRow(row) : (row.children ?? [row]),
    );
    if (today === undefined) return listed;
    const lastPaid = await this.lastPaidDatesOfOpen(month, today, reconciliation);
    return listed.map((row) => markNotYetDue(row, month, today, lastPaid));
  }

  // Only the month in progress needs a due day; the past is all due and the future none.
  private async lastPaidDatesOfOpen(month: string, today: string, reconciliation: MonthlyReconciliation) {
    if (month !== today.slice(0, 7)) return new Map<number, string>();
    return lastPaidDates(await this.matchingService.getPastCharges(reconciliation));
  }

  private async buildCategoryReconciliation(
    month: string,
    reconciliation: MonthlyReconciliation,
    categoryTree: CategoryWithPath[],
    includes: (category: string, amount: number) => boolean,
  ): Promise<CategoryReconciliation[]> {
    const categoryNotes =
      await this.categoryNoteService.getCategoryNotesByMonth(month);
    const notesMap = new Map<string, string>();
    categoryNotes.forEach((note) => {
      notesMap.set(note.category, note.notes);
    });

    const coveredTransactionIds = new Set(
      (reconciliation.category_forecast_aggregations ?? []).flatMap((agg) =>
        agg.transactions.map((t) => t.transaction_id),
      ),
    );
    const openForecastKeys = new Set(
      reconciliation.unmatched_forecasts.map(rowOccurrenceKey),
    );

    const transactionsByCategory = groupByCategory(
      reconciliation.transactions
        .filter((t) => includes(t.category, t.amount))
        .map((t) => ({
          ...t,
          status: transactionStatus(t, coveredTransactionIds),
        })),
    );
    const forecastsByCategory = groupByCategory(
      reconciliation.forecast_items
        .filter((f) => includes(f.category, f.forecasted_amount))
        .map((f) => ({ ...f, status: forecastStatus(f, openForecastKeys) })),
    );

    const toReconciliation = (
      category: string,
      stats: CategoryStats,
    ): CategoryReconciliation => {
      const forecasts = forecastsByCategory.get(category);
      return withStats(
        {
          category,
          transactions: transactionsByCategory.get(category),
          forecasts,
          notes: notesMap.get(category),
          budget: budgetOf(forecasts),
        },
        stats,
      );
    };

    const directStats = (category: string): CategoryStats =>
      categoryStats(
        transactionsByCategory.get(category) ?? [],
        forecastsByCategory.get(category) ?? [],
      );

    const buildHierarchicalReconciliation = (
      cat: CategoryWithPath,
      depth: number = 0,
    ): CategoryReconciliation | null => {
      const children = (cat.children ?? [])
        .map((child) => buildHierarchicalReconciliation(child, depth + 1))
        .filter((child): child is CategoryReconciliation => child !== null);
      const stats = sumStats([directStats(cat.name), ...children]);

      // Item counts, not totals: open items netting to $0 must keep their category.
      if (stats.transaction_count === 0 && stats.forecast_count === 0) {
        return null;
      }

      return withHeldElsewhere({
        ...toReconciliation(cat.name, stats),
        category_id: cat.id,
        parent_id: cat.parent_id,
        depth,
        path: cat.path,
        children: children.length > 0 ? children : undefined,
      });
    };

    const hierarchicalData: CategoryReconciliation[] = [];
    for (const rootCat of categoryTree) {
      const catRec = buildHierarchicalReconciliation(rootCat, 0);
      if (catRec) {
        hierarchicalData.push(catRec);
      }
    }

    const treeNames = new Set<string>();
    const collectNames = (cat: CategoryWithPath) => {
      treeNames.add(cat.name);
      cat.children?.forEach(collectNames);
    };
    categoryTree.forEach(collectNames);

    const outsideTree = new Set(
      [...forecastsByCategory.keys(), ...transactionsByCategory.keys()].filter(
        (name) => !treeNames.has(name),
      ),
    );
    const uncategorized = [...outsideTree].map((name) =>
      toReconciliation(name, directStats(name)),
    );

    if (uncategorized.length > 0) {
      hierarchicalData.push({
        ...toReconciliation("Other Categories", sumStats(uncategorized)),
        depth: 0,
        children: uncategorized,
      });
    }

    return hierarchicalData;
  }

  // ==================== Category Notes ====================

  /** Get all category notes for a specific month */
  async getCategoryNotesByMonth(
    month: string,
  ): Promise<Array<{ category: string; notes: string; month: string }>> {
    return this.categoryNoteService.getCategoryNotesByMonth(month);
  }

  /** Create or update a category note */
  async upsertCategoryNote(
    month: string,
    category: string,
    notes: string,
  ): Promise<{ category: string; notes: string; month: string }> {
    return this.categoryNoteService.upsertCategoryNote(month, category, notes);
  }

  /** Delete a category note */
  async deleteCategoryNote(month: string, category: string): Promise<void> {
    return this.categoryNoteService.deleteCategoryNote(month, category);
  }

  /** Bulk mark forecast occurrences (for one month) and transactions as reviewed */
  async bulkMarkAsReviewed(
    forecastOccurrences: ForecastOccurrence[],
    transactionIds: number[],
    month: string,
  ): Promise<{ changedForecastOccurrences: ForecastOccurrence[]; changedTransactionIds: number[] }> {
    return {
      changedForecastOccurrences: await this.forecastRepo.markReviewedForMonth(
        forecastOccurrences,
        month,
      ),
      changedTransactionIds: await this.transactionRepo.markAsReviewed(transactionIds),
    };
  }

  /** Undo a review: items return to Needs Review; returns how many rows changed */
  async bulkUnmarkReviewed(
    forecastOccurrences: ForecastOccurrence[],
    transactionIds: number[],
    month: string,
  ): Promise<number> {
    const forecasts = await this.forecastRepo.unmarkReviewedForMonth(forecastOccurrences, month);
    const transactions = await this.transactionRepo.unmarkAsReviewed(transactionIds);
    return forecasts + transactions;
  }
}
