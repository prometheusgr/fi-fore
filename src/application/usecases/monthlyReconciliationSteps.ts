import { CategoryWithPath } from "../../models/Category";
import {
  CategoryForecastAggregation,
  CrossMonthMatch,
  ForecastItemWithMatch,
  MonthlyReconciliation,
  TransactionWithMatch,
  TransferLegSummary,
  countsTowardPlan,
  isDelayedOrCancelled,
  occurrenceKey,
} from "../../models/Reconciliation";
import { ForecastDelay, ForecastItem, MonthlyForecast, planItemLabel } from "../../models/Forecast";
import { Transaction } from "../../models/Transaction";
import { countsAsIncome } from "../../utils/CategoryClassificationUtils";
import { accountTypeOf } from "../../models/Account";

export type MatchType = "manual" | "suggested";

export interface ForecastMatch {
  transaction: Transaction;
  matchId: number;
  matchType: MatchType;
}

export interface TransactionMatch {
  forecast: ForecastItem;
  matchId: number;
  matchType: MatchType;
  matchConfidence?: number;
  forecastMonth?: string;
}

export interface ForecastOccurrence {
  forecast: ForecastItem;
  occurrenceMonth: string;
  delayedFrom?: string;
}

export interface OccurrenceStatus {
  reviewedKeys: Set<string>;
  delayedTo: Map<number, string>;
  cancelledIds: Set<number>;
}

type Summary = MonthlyReconciliation["summary"];
type NeedsReview = Pick<
  MonthlyReconciliation,
  "unmatched_forecasts" | "unmatched_transactions" | "reviewed_forecasts" | "reviewed_transactions"
>;

export function inAccountTypes(accountTypes: string[], accountType: string | null | undefined): boolean {
  return accountTypes.includes(accountTypeOf(accountType));
}

export function forecastsInScope(monthlyForecast: MonthlyForecast, accountTypes: string[]): ForecastItem[] {
  return [...monthlyForecast.income.items, ...monthlyForecast.expenses.items].filter((f) =>
    inAccountTypes(accountTypes, f.account_type),
  );
}

// A transfer leg is neither spending nor income, so reconciliation never sees it.
export function splitTransfers(inScope: Transaction[]): {
  transactions: Transaction[];
  transferTransactions: TransferLegSummary[];
} {
  return {
    transactions: inScope.filter((t) => t.transfer_id == null),
    transferTransactions: inScope
      .filter((t) => t.transfer_id != null)
      .map((t) => ({
        transaction_id: t.id,
        date: t.date,
        account: t.account,
        description: t.description,
        amount: t.amount,
        other_account: t.transfer_other_account ?? "",
        auto_paired: Boolean(t.transfer_auto_paired),
      })),
  };
}

// A recurring forecast delayed into the month is its own occurrence beside the month's own (#447).
export function forecastOccurrences(
  month: string,
  forecasts: ForecastItem[],
  delayedIn: Array<{ item: ForecastItem; delay: Pick<ForecastDelay, "from_month"> }>,
): ForecastOccurrence[] {
  return [
    ...forecasts.map((forecast) => ({ forecast, occurrenceMonth: month, delayedFrom: undefined })),
    ...delayedIn.map(({ item, delay }) => ({ forecast: item, occurrenceMonth: delay.from_month, delayedFrom: delay.from_month })),
  ];
}

function varianceOf(actual: number | undefined, planned: number): { variance?: number; percent?: number } {
  if (actual === undefined) return {};
  const variance = actual - planned;
  return { variance, percent: planned !== 0 ? (variance / Math.abs(planned)) * 100 : undefined };
}

export function withForecastMatch(
  { forecast, occurrenceMonth, delayedFrom }: ForecastOccurrence,
  match: ForecastMatch | undefined,
  status: OccurrenceStatus,
): ForecastItemWithMatch {
  const { variance, percent } = varianceOf(match?.transaction.amount, forecast.amount);
  const isOwn = delayedFrom === undefined;
  return {
    forecast_id: forecast.id,
    occurrence_month: occurrenceMonth,
    delayed_from: delayedFrom,
    category: forecast.category,
    forecasted_amount: forecast.amount,
    frequency: forecast.frequency,
    interval_months: forecast.interval_months,
    forecast_type: forecast.forecast_type,
    account_type: forecast.account_type,
    target_month: forecast.target_month,
    scenario_id: forecast.scenario_id,
    scenario_name: forecast.scenario_name,
    notes: forecast.notes,
    title: forecast.title,
    match_id: match?.matchId,
    transaction_id: match?.transaction.id,
    actual_amount: match?.transaction.amount,
    transaction_date: match?.transaction.date,
    transaction_description: match?.transaction.description,
    transaction_account: match?.transaction.account,
    match_type: match?.matchType,
    variance,
    variance_percent: percent,
    is_matched: !!match,
    reviewed: status.reviewedKeys.has(occurrenceKey(forecast.id, occurrenceMonth)),
    delayed_to: isOwn ? status.delayedTo.get(forecast.id) : undefined,
    cancelled: (isOwn && status.cancelledIds.has(forecast.id)) || undefined,
  };
}

export function withTransactionMatch(transaction: Transaction, match?: TransactionMatch): TransactionWithMatch {
  const { variance, percent } = match ? varianceOf(transaction.amount, match.forecast.amount) : {};
  return {
    transaction_id: transaction.id,
    date: transaction.date,
    account: transaction.account,
    description: transaction.description,
    amount: transaction.amount,
    category: transaction.category,
    original_category: transaction.original_category,
    category_source: transaction.category_source,
    account_type: transaction.account_type,
    rule_category_override_id: transaction.rule_category_override_id,
    account_default_rule_category_id: transaction.account_default_rule_category_id,
    effective_rule_category_name: transaction.effective_rule_category_name,
    effective_rule_category_id: transaction.effective_rule_category_id,
    match_id: match?.matchId,
    forecast_id: match?.forecast.id,
    forecasted_amount: match?.forecast.amount,
    match_type: match?.matchType,
    match_confidence: match?.matchConfidence,
    matched_forecast_month: match?.forecastMonth,
    variance,
    variance_percent: percent,
    is_matched: !!match,
    reviewed: !!transaction.reviewed,
    history: !!transaction.history,
    account_auto_reconcile: !!transaction.account_auto_reconcile,
    notes: transaction.notes ?? undefined,
  };
}

// In place: the aggregations hold these same rows, so they read the change too.
export function markCoveredByCategoryForecasts(
  transactions: TransactionWithMatch[],
  aggregations: Pick<CategoryForecastAggregation, "transactions">[],
): void {
  const covered = new Set(aggregations.flatMap((agg) => agg.transactions.map((t) => t.transaction_id)));
  for (const txn of transactions) {
    if (!txn.is_matched && covered.has(txn.transaction_id)) txn.is_matched = true;
  }
}

export function mapCategoryPaths(tree: CategoryWithPath[]): Map<string, string> {
  const paths = new Map<string, string>();
  const walk = (nodes: CategoryWithPath[]) => {
    for (const node of nodes) {
      paths.set(node.name, node.path);
      if (node.children) walk(node.children);
    }
  };
  walk(tree);
  return paths;
}

function flowOf(category: string, amount: number, incomeCategoryNames: Set<string>): CrossMonthMatch["flow"] {
  return countsAsIncome(category, amount, incomeCategoryNames) ? "income" : "expenses";
}

function crossMonthMatches(
  month: string,
  forecasts: ForecastItemWithMatch[],
  transactions: TransactionWithMatch[],
  incomeCategoryNames: Set<string>,
): CrossMonthMatch[] {
  const countedOut = transactions
    .filter((t) => t.matched_forecast_month)
    .map((t): CrossMonthMatch => ({
      flow: flowOf(t.category, t.amount, incomeCategoryNames),
      direction: "out",
      date: t.date,
      description: t.description,
      amount: t.amount,
      other_month: t.matched_forecast_month!,
    }));
  const paidElsewhere = forecasts
    .filter((f) => f.is_matched && f.transaction_date && !f.transaction_date.startsWith(month))
    .map((f): CrossMonthMatch => ({
      flow: flowOf(f.category, f.forecasted_amount, incomeCategoryNames),
      direction: "in",
      date: f.transaction_date!,
      description: f.transaction_description || planItemLabel(f),
      amount: f.actual_amount ?? f.forecasted_amount,
      other_month: f.transaction_date!.slice(0, 7),
    }));
  return [...countedOut, ...paidElsewhere].sort((a, b) => a.date.localeCompare(b.date));
}

const sum = <T>(rows: T[], amountOf: (row: T) => number) => rows.reduce((total, row) => total + amountOf(row), 0);
const percentOf = (variance: number, base: number) => (base !== 0 ? (variance / Math.abs(base)) * 100 : 0);

export function summarize(
  month: string,
  forecasts: ForecastItemWithMatch[],
  transactions: TransactionWithMatch[],
  incomeCategoryNames: Set<string>,
): Summary {
  const plannedForecasts = forecasts.filter(countsTowardPlan);
  const plansIncome = (f: ForecastItemWithMatch) => flowOf(f.category, f.forecasted_amount, incomeCategoryNames) === "income";
  const earnsIncome = (t: TransactionWithMatch) => flowOf(t.category, t.amount, incomeCategoryNames) === "income";
  const actualIncome = transactions.filter(earnsIncome);

  const totalForecastedIncome = sum(plannedForecasts.filter(plansIncome), (f) => f.forecasted_amount);
  const totalActualIncome = sum(actualIncome, (t) => t.amount);
  const totalForecastedExpenses = sum(plannedForecasts.filter((f) => !plansIncome(f)), (f) => f.forecasted_amount);
  const totalActualExpenses = sum(transactions.filter((t) => !earnsIncome(t)), (t) => t.amount);
  const incomeVariance = totalActualIncome - totalForecastedIncome;
  const expensesVariance = totalActualExpenses - totalForecastedExpenses;
  const netForecasted = totalForecastedIncome + totalForecastedExpenses;
  const netActual = totalActualIncome + totalActualExpenses;
  const netVariance = netActual - netForecasted;

  const transactionForecasts = forecasts.filter((f) => f.forecast_type !== "category");
  const matchedForecasts = forecasts.filter((f) => f.is_matched);

  return {
    total_forecasted_income: totalForecastedIncome,
    total_actual_income: totalActualIncome,
    income_variance: incomeVariance,
    income_variance_percent: totalForecastedIncome !== 0 ? (incomeVariance / totalForecastedIncome) * 100 : 0,
    total_forecasted_expenses: totalForecastedExpenses,
    total_actual_expenses: totalActualExpenses,
    expenses_variance: expensesVariance,
    expenses_variance_percent: percentOf(expensesVariance, totalForecastedExpenses),
    net_forecasted: netForecasted,
    net_actual: netActual,
    net_variance: netVariance,
    net_variance_percent: percentOf(netVariance, netForecasted),
    matched_forecast_items: matchedForecasts.length,
    total_forecast_items: forecasts.length,
    matched_transactions: transactions.filter((t) => t.is_matched).length,
    total_transactions: transactions.length,
    match_rate: transactionForecasts.length > 0 ? (matchedForecasts.length / transactionForecasts.length) * 100 : 0,
    uncategorized_income: sum(actualIncome.filter((t) => !incomeCategoryNames.has(t.category)), (t) => t.amount),
    cross_month_matches: crossMonthMatches(month, forecasts, transactions, incomeCategoryNames),
  };
}

// Needs Review shows the open rows; reviewed ones stay listed for undo (#1481), a Skip Needs Review account's with them (#2686).
export function needsReview(
  forecasts: ForecastItemWithMatch[],
  transactions: TransactionWithMatch[],
  categoryPaths: Map<string, string>,
): NeedsReview {
  const reviewable = forecasts
    .filter((f) => f.forecast_type !== "category" && !isDelayedOrCancelled(f))
    .map((f) => ({ ...f, category_path: categoryPaths.get(f.category) }));
  const reviewForecasts = reviewable.filter((f) => !f.is_matched);
  const reviewTransactions = transactions
    .filter((t) => !t.is_matched && !t.history)
    .map((t) => ({ ...t, category_path: categoryPaths.get(t.category) }));
  return {
    unmatched_forecasts: reviewForecasts.filter((f) => !f.reviewed),
    unmatched_transactions: reviewTransactions.filter((t) => !t.reviewed && !t.account_auto_reconcile),
    reviewed_forecasts: reviewable.filter((f) => f.reviewed),
    reviewed_transactions: reviewTransactions.filter((t) => t.reviewed || t.account_auto_reconcile),
  };
}
