import type {
  ForecastItemWithMatch,
  MatchSuggestion,
  MonthlyReconciliation,
  TransactionWithMatch,
  TransferSuggestion,
} from "../models/Reconciliation";
import { planItemLabel } from "../models/Forecast";
import type { Transaction } from "../models/Transaction";
import type { TransactionStatus } from "../models/TransactionStatus";
import { groupNeedsReview } from "./needsReviewGroups";

export interface TransactionStatusInput {
  reconciliation: Pick<
    MonthlyReconciliation,
    | "forecast_items"
    | "transactions"
    | "unmatched_forecasts"
    | "unmatched_transactions"
    | "transfer_transactions"
    | "transfer_suggestions"
    | "category_forecast_aggregations"
  >;
  /** The suggestions Needs Review shows for the month */
  suggestions: MatchSuggestion[];
  /** Plan items matched from another month, which the month's own list doesn't hold */
  planNames: Map<number, string>;
}

/** A plan item's name as its rows read it: its notes, else its category */
export function planName(forecast: Pick<ForecastItemWithMatch, "notes" | "category">): string {
  return planItemLabel(forecast);
}

function needsReviewStatuses(input: TransactionStatusInput, statuses: Map<number, TransactionStatus>): void {
  const { reconciliation } = input;
  const groups = groupNeedsReview({
    forecasts: reconciliation.unmatched_forecasts,
    transactions: reconciliation.unmatched_transactions,
    suggestions: input.suggestions,
    transferSuggestions: reconciliation.transfer_suggestions,
    offAmount: [],
  });
  for (const { transaction, forecast } of groups.suggested) {
    statuses.set(transaction.transaction_id, {
      kind: "suggested",
      plan: planName(forecast),
      forecastId: forecast.forecast_id,
      delayedFrom: forecast.delayed_from,
    });
  }
  const listed = new Set(reconciliation.unmatched_transactions.map((t) => t.transaction_id));
  for (const { pair } of groups.transfers) setTransferSuggested(pair, listed, statuses);
  for (const t of groups.noPlan) statuses.set(t.transaction_id, { kind: "needs-review" });
}

// Both legs of a suggested pair read as one decision, each naming the other's account.
function setTransferSuggested(pair: TransferSuggestion, listed: Set<number>, statuses: Map<number, TransactionStatus>): void {
  const ids = { firstId: pair.out.transaction_id, secondId: pair.into.transaction_id };
  if (listed.has(pair.out.transaction_id)) {
    statuses.set(pair.out.transaction_id, { kind: "transfer-suggested", direction: "to", otherAccount: pair.into.account, ...ids });
  }
  if (listed.has(pair.into.transaction_id)) {
    statuses.set(pair.into.transaction_id, { kind: "transfer-suggested", direction: "from", otherAccount: pair.out.account, ...ids });
  }
}

function budgetNames(input: TransactionStatusInput): Map<number, string> {
  const names = new Map<number, string>();
  for (const aggregation of input.reconciliation.category_forecast_aggregations ?? []) {
    for (const t of aggregation.transactions) names.set(t.transaction_id, planName(aggregation.forecast));
  }
  return names;
}

// match_id, not is_matched: a category budget also sets is_matched on what it covers.
function settledStatus(
  t: TransactionWithMatch,
  input: TransactionStatusInput,
  budgets: Map<number, string>,
): TransactionStatus {
  if (t.match_id != null) {
    const forecast = input.reconciliation.forecast_items.find((f) => f.forecast_id === t.forecast_id);
    const plan = forecast ? planName(forecast) : (input.planNames.get(t.forecast_id ?? -1) ?? t.category);
    return { kind: "matched", plan, matchId: t.match_id };
  }
  const budget = budgets.get(t.transaction_id);
  if (t.is_matched && budget) return { kind: "budget", budget };
  if (t.account_auto_reconcile) return { kind: "not-in-plan", reviewed: true, skipsReview: true };
  return { kind: "not-in-plan", reviewed: Boolean(t.reviewed) };
}

/** Each of the month's bank rows, by id, as Days reads it: matched, in a budget, a transfer, needs review or not in the plan */
export function transactionStatuses(input: TransactionStatusInput): Map<number, TransactionStatus> {
  const statuses = new Map<number, TransactionStatus>();
  needsReviewStatuses(input, statuses);
  const budgets = budgetNames(input);
  for (const t of input.reconciliation.transactions) {
    if (!statuses.has(t.transaction_id)) statuses.set(t.transaction_id, settledStatus(t, input, budgets));
  }
  for (const leg of input.reconciliation.transfer_transactions) {
    statuses.set(leg.transaction_id, {
      kind: "transfer",
      direction: leg.amount < 0 ? "to" : "from",
      otherAccount: leg.other_account,
      autoPaired: Boolean(leg.auto_paired),
    });
  }
  return statuses;
}

/** A Transactions page row as the shared row reads it; the page's query already names the bucket */
export function bankRowFields(t: Transaction): TransactionWithMatch {
  return {
    transaction_id: t.id,
    date: t.date,
    account: t.account ?? "",
    description: t.description,
    amount: t.amount,
    category: t.category,
    original_category: t.original_category,
    category_source: t.category_source,
    account_type: t.account_type,
    rule_category_override_id: t.rule_category_override_id ?? undefined,
    account_default_rule_category_id: t.account_default_rule_category_id ?? undefined,
    effective_rule_category_name: t.effective_rule_category_name,
    effective_rule_category_id: t.effective_rule_category_id,
    reviewed: Boolean(t.reviewed),
    is_matched: false,
  };
}
