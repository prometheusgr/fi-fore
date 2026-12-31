/** Reconciliation models for comparing forecasts with actual transactions */

import type { CategorySource } from "./CategoryRule";
import type { BucketSource } from "./BudgetRule";

// A whole percent from "any difference" to "double the plan"; past that nothing is off-amount.
export const MIN_OFF_AMOUNT_PERCENT = 1;
export const MAX_OFF_AMOUNT_PERCENT = 100;

export interface ReconciliationMatch {
  id: number;
  forecast_item_id: number;
  transaction_id: number;
  match_type: "manual" | "suggested"; // How the match was created
  match_confidence?: number; // 0-100 for suggested matches
  notes?: string;
  forecast_month?: string; // YYYY-MM format: which month's reconciliation shows the match
  occurrence_month?: string; // YYYY-MM the occurrence was due; differs from forecast_month for one delayed into it
  created_at?: string;
  updated_at?: string;
}

export interface ForecastItemWithMatch {
  // Forecast item details
  forecast_id: number;
  category: string;
  forecasted_amount: number;
  frequency: "monthly" | "quarterly" | "yearly" | "once";
  interval_months?: number | null; // Monthly items repeating every N months (#1362); the frequency badge reads it
  forecast_type?: "transaction" | "category"; // Type of forecast: transaction-specific or category-level aggregate
  account_type?: "cash" | "credit" | "investment"; // Which account type this forecast applies to
  target_month?: string;
  scenario_id?: number;
  scenario_name?: string;
  notes?: string; // Transaction matching text (#2283)
  title?: string | null; // What the household calls it (#2283)
  reviewed?: boolean; // Reviewed for this month (forecast_reviews)
  occurrence_month?: string; // YYYY-MM this occurrence was due; with forecast_id it identifies the row
  delayed_from?: string; // YYYY-MM a recurring occurrence was delayed here from (forecast_delays)
  delayed_to?: string; // YYYY-MM it was delayed to from this month (forecast_delays)
  cancelled?: boolean; // Cancelled for this month (forecast_cancellations)
  category_path?: string; // "Parent > Child", set on items needing review
  effective_rule_category_name?: string; // The category's bucket, named per request for the row (#2353)
  effective_rule_category_color?: string; // That bucket's stored color, which only a custom bucket draws in (#2364)

  // Match details (if matched)
  match_id?: number;
  transaction_id?: number;
  actual_amount?: number;
  transaction_date?: string;
  transaction_description?: string;
  transaction_account?: string;
  match_type?: "manual" | "suggested";
  match_confidence?: number;

  // Calculated fields
  variance?: number; // actual - forecasted
  variance_percent?: number;
  is_matched: boolean;
}

/** The key a match slot is filed under: an occurrence delayed in sits beside the month's own. */
export function occurrenceKey(
  forecastId: number,
  occurrenceMonth: string | undefined,
): string {
  return `${forecastId}|${occurrenceMonth ?? ""}`;
}

export function rowOccurrenceKey(
  row: Pick<ForecastItemWithMatch, "forecast_id" | "occurrence_month">,
): string {
  return occurrenceKey(row.forecast_id, row.occurrence_month);
}

type PlanFields = Pick<ForecastItemWithMatch, "is_matched" | "delayed_to" | "cancelled">;

export function isDelayedOrCancelled(forecast: PlanFields): boolean {
  return forecast.delayed_to != null || !!forecast.cancelled;
}

// A match means the money happened this month, whatever was decided later.
export function countsTowardPlan(forecast: PlanFields): boolean {
  return forecast.is_matched || !isDelayedOrCancelled(forecast);
}

export interface TransferLegSummary {
  transaction_id: number;
  date: string;
  account: string;
  description: string;
  amount: number;
  other_account: string;
  auto_paired?: boolean;
}

export interface TransferSuggestionLeg {
  transaction_id: number;
  date: string;
  account: string;
  description: string;
  amount: number;
}

/** Two unpaired transactions that look like one transfer; unambiguous ones are what auto-pair and Pair all apply. */
export interface TransferSuggestion {
  out: TransferSuggestionLeg;
  into: TransferSuggestionLeg;
  unambiguous: boolean;
}

export interface TransactionWithMatch {
  // Transaction details
  transaction_id: number;
  date: string;
  account: string;
  description: string;
  amount: number;
  category: string;
  category_path?: string; // "Parent > Child", set on items needing review
  original_category?: string; // Original category from import
  category_source?: CategorySource;
  account_type?: string;
  reviewed?: boolean; // Whether this unmatched transaction has been reviewed by the user
  reviewed_date?: string; // When the transaction was marked as reviewed
  history?: boolean; // Imported as history, so it never needs review (#1113)
  account_auto_reconcile?: boolean; // Its account skips Needs Review (#2686)
  notes?: string; // Free text on the charge, such as who was asked about it (#2689)

  // Budget category fields
  rule_category_override_id?: number; // Override for budget rule category
  account_default_rule_category_id?: number; // The account's default bucket, ahead of the category's
  effective_rule_category_name?: string; // Effective budget category name
  effective_rule_category_color?: string; // That bucket's stored color, which only a custom bucket draws in (#2364)
  effective_rule_category_id?: number; // Effective budget category ID
  effective_rule_category_source?: BucketSource; // What supplies that bucket (#2424)
  effective_rule_category_assumed?: boolean; // The category's bucket is fi-fore's guess (#758, #2424)

  // Match details (if matched)
  match_id?: number;
  forecast_id?: number;
  forecasted_amount?: number;
  match_type?: "manual" | "suggested";
  match_confidence?: number;
  matched_forecast_month?: string; // Set when the match belongs to another month's forecast (#1461)

  // Calculated fields
  variance?: number; // actual - forecasted
  variance_percent?: number;
  is_matched: boolean;
}

/** "out": this month's transaction counts toward another month's forecast; "in": this month's forecast was paid in another month. */
export interface CrossMonthMatch {
  flow: "income" | "expenses";
  direction: "out" | "in";
  date: string;
  description: string;
  amount: number;
  other_month: string;
}

export interface MonthlyReconciliation {
  month: string; // YYYY-MM format

  // Summary statistics
  summary: {
    total_forecasted_income: number;
    total_actual_income: number;
    income_variance: number;
    income_variance_percent: number;

    total_forecasted_expenses: number;
    total_actual_expenses: number;
    expenses_variance: number;
    expenses_variance_percent: number;

    net_forecasted: number;
    net_actual: number;
    net_variance: number;
    net_variance_percent: number;

    matched_forecast_items: number;
    total_forecast_items: number;
    matched_transactions: number;
    total_transactions: number;

    match_rate: number; // Percentage of items successfully matched

    uncategorized_income?: number; // Uncategorized deposits counted in total_actual_income (#1484)
    cross_month_matches?: CrossMonthMatch[]; // Explains totals a match across the month edge moves (#1467)
  };

  // Detailed breakdowns
  forecast_items: ForecastItemWithMatch[]; // All forecast items for the month
  transactions: TransactionWithMatch[]; // All transactions for the month

  // Items needing attention
  unmatched_forecasts: ForecastItemWithMatch[]; // Forecasted but no actual transaction
  unmatched_transactions: TransactionWithMatch[]; // Actual transactions not in forecast

  // Items the user marked reviewed, so the review can be undone
  reviewed_forecasts: ForecastItemWithMatch[];
  reviewed_transactions: TransactionWithMatch[];

  // Transfer legs: counted nowhere else, listed so the mark can be undone
  transfer_transactions: TransferLegSummary[];
  transfer_suggestions: TransferSuggestion[];

  // Category forecast aggregations
  category_forecast_aggregations?: CategoryForecastAggregation[]; // Category forecasts with their aggregated transactions
}

export interface ReconciliationAccuracy {
  // Period covered
  start_month: string;
  end_month: string;
  months_analyzed: number;

  // Overall accuracy metrics
  overall: {
    avg_forecast_accuracy: number; // How close forecasts are on average (100% = perfect)
    avg_match_rate: number; // How many items get matched
    total_variance: number; // Total dollars off across all months
  };

  // Monthly breakdown
  monthly_accuracy: {
    month: string;
    forecast_accuracy: number;
    match_rate: number;
    variance: number;
  }[];

  // Category-level insights
  category_performance: {
    category: string;
    avg_accuracy: number;
    avg_variance: number;
    times_forecasted: number;
    times_matched: number;
  }[];
}

/** A charge matched to a plan item in an earlier month */
export interface PastCharge {
  date: string;
  description: string;
  amount: number;
}

/** A transaction already linked to the plan item occurrence a new link would join (#2681) */
export interface OccurrenceLink {
  transactionId: number;
  description: string;
  date: string;
  amount: number;
}

/** A name word, lowercase with apostrophes and ampersands joined (Joe's is joes), and where it sits in the original text (#2390) */
export interface NameRun {
  word: string;
  start: number;
  end: number;
}

/** Why the scorer matched a charge to a plan item, from its own inputs (#2383); a field the plan doesn't store is left out */
export interface MatchEvidence {
  // lowercase words each side shares, where they sit in that side's text, and whether they earned description points (#2390)
  name?: { charge: string[]; plan: string[]; chargeRuns: NameRun[]; planRuns: NameRun[]; scored: boolean };
  amountGap: number; // charge beyond plan in the plan's direction; 0 is the same amount
  accountType?: { plan: string; charge: string };
}

export interface MatchSuggestion {
  forecast_item_id: number;
  occurrence_month?: string; // which occurrence of the forecast the suggestion fills
  transaction_id: number;
  confidence: number; // 0-100
  reason: string; // Why this match is suggested (e.g., "Same category and similar amount")

  // Context for display
  forecast_category: string;
  forecast_amount: number;
  transaction_date: string;
  transaction_description: string;
  transaction_amount: number;
  amount_difference: number;
  bulk_acceptable?: boolean; // Accept all links it (#506)
  evidence?: MatchEvidence;
}

// Category view item status (docs/CATEGORY_VIEW_SPEC.md); a category-forecast budget itself is "covered".
export type CategoryItemStatus = "open" | "matched" | "covered" | "reviewed";

export type CategoryTransaction = TransactionWithMatch & {
  status: CategoryItemStatus;
};

export type CategoryForecast = ForecastItemWithMatch & {
  status: CategoryItemStatus;
  not_yet_due?: boolean; // Open income deposit whose day hasn't come (#2314); unset when not worked out
};

/** A category's own category forecast for the month; amount is signed like forecasted_amount. */
export interface CategoryBudget {
  forecast_id: number;
  amount: number;
  frequency: ForecastItemWithMatch["frequency"];
  delayed_to?: string;
  cancelled: boolean;
  // Subcategories whose own budget in effect holds their charges (#2556); unset when none.
  held_elsewhere?: string[];
}

/** "Food, other" while a subcategory holds its own budget, else the plain name (#2556) */
export function ownBudgetName(category: string, heldElsewhere: string[] | undefined): string {
  return heldElsewhere && heldElsewhere.length > 0 ? `${category}, other` : category;
}

/** "Dining", "Dining and Food itself", "A, B and C" */
export function wordList(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export function isActiveBudget(budget: Pick<CategoryBudget, "delayed_to" | "cancelled">): boolean {
  return budget.delayed_to == null && !budget.cancelled;
}

/** Category-level reconciliation showing aggregate totals */
export interface CategoryReconciliation {
  category: string;
  forecasted_total: number;
  actual_total: number;
  variance: number;
  variance_percent: number;
  forecast_count: number; // Number of forecast items
  transaction_count: number; // Number of transactions
  matched_count: number; // Number of matched items
  open_count: number; // Items with status "open", rolled up from children
  open_charge_count: number; // The open items that are charges; the rest are plan items
  category_id?: number; // For hierarchical display
  parent_id?: number | null; // For hierarchical display
  depth?: number; // For hierarchical display
  path?: string; // Full category path for hierarchical display
  children?: CategoryReconciliation[]; // Child categories
  transactions?: CategoryTransaction[]; // Transactions for this category (direct, not rolled up)
  forecasts?: CategoryForecast[]; // Forecast items for this category (direct, not rolled up)
  notes?: string; // Monthly notes for this category
  budget?: CategoryBudget; // This category's own category forecast, not a parent's
}

/** Category reconciliation notes for a specific month */
export interface CategoryReconciliationNote {
  id: number;
  month: string;
  category: string;
  notes: string;
  created_at?: string;
  updated_at?: string;
}

/** Subcategory breakdown showing transactions grouped by child category */
export interface SubcategoryBreakdown {
  category: string;
  transactions: TransactionWithMatch[];
  total: number;
}

/** A category forecast with every transaction it covers, child categories included */
export interface CategoryForecastAggregation {
  forecast: ForecastItemWithMatch;
  transactions: TransactionWithMatch[];
  forecastAmount: number;
  actualTotal: number;
  variance: number;
  variancePercent: number;
  transactionCount: number;
  subcategoryBreakdown: SubcategoryBreakdown[]; // Transactions grouped by subcategory
}
