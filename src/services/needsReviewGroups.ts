import {
  rowOccurrenceKey,
  type MonthlyReconciliation,
  type ForecastItemWithMatch,
  type MatchSuggestion,
  type TransactionWithMatch,
  type TransferSuggestion,
} from "../models/Reconciliation";
import type { CategoryWithPath } from "../models/Category";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { suggestRulePattern } from "../utils/rulePattern";
import { buildTopSuggestionMap } from "./suggestedMatches";
import type { OffAmountSurprise } from "./SurpriseService";

export interface SuggestedMatchRow {
  transaction: TransactionWithMatch;
  forecast: ForecastItemWithMatch;
  suggestion: MatchSuggestion;
}

export interface TransferRow {
  transaction: TransactionWithMatch;
  pair: TransferSuggestion;
  direction: "out" | "into";
}

/** Needs Review by what fi-fore thinks happened (#2338); each listed item sits in exactly one group */
export interface NeedsReviewGroups {
  suggested: SuggestedMatchRow[];
  transfers: TransferRow[];
  offAmount: OffAmountSurprise[];
  noPlan: TransactionWithMatch[];
  /** noPlan again, split by category (#2557) */
  noPlanByCategory: NoPlanCategoryGroup[];
  planItems: ForecastItemWithMatch[];
}

export interface NeedsReviewInput extends NoPlanCategoryContext {
  forecasts: ForecastItemWithMatch[];
  transactions: TransactionWithMatch[];
  suggestions: MatchSuggestion[];
  transferSuggestions: TransferSuggestion[];
  offAmount: OffAmountSurprise[];
}

/** Sort forecasts by their top suggestion confidence (descending) */
export function sortForecastsByConfidence(
  forecasts: ForecastItemWithMatch[],
  top: Map<string, MatchSuggestion>,
): ForecastItemWithMatch[] {
  const confidence = (f: ForecastItemWithMatch) => top.get(rowOccurrenceKey(f))?.confidence ?? -1;
  return [...forecasts].sort((a, b) => confidence(b) - confidence(a));
}

function pairSuggestions(input: NeedsReviewInput, unclaimed: Map<number, TransactionWithMatch>) {
  const top = buildTopSuggestionMap(input.suggestions);
  const suggested: SuggestedMatchRow[] = [];
  const planItems: ForecastItemWithMatch[] = [];
  for (const forecast of sortForecastsByConfidence(input.forecasts, top)) {
    const suggestion = top.get(rowOccurrenceKey(forecast));
    const transaction = suggestion && unclaimed.get(suggestion.transaction_id);
    if (suggestion && transaction) {
      unclaimed.delete(transaction.transaction_id);
      suggested.push({ transaction, forecast, suggestion });
    } else {
      planItems.push(forecast);
    }
  }
  return { suggested, planItems };
}

// One pair is one decision, so its listed legs fold into one row, led by the money going out.
function foldTransfers(pairs: TransferSuggestion[], unclaimed: Map<number, TransactionWithMatch>): TransferRow[] {
  const rows: TransferRow[] = [];
  for (const pair of pairs) {
    const out = unclaimed.get(pair.out.transaction_id);
    const into = unclaimed.get(pair.into.transaction_id);
    const transaction = out ?? into;
    if (!transaction) continue;
    unclaimed.delete(pair.out.transaction_id);
    unclaimed.delete(pair.into.transaction_id);
    rows.push({ transaction, pair, direction: out ? "out" : "into" });
  }
  return rows;
}

export function groupNeedsReview(input: NeedsReviewInput): NeedsReviewGroups {
  const unclaimed = new Map(input.transactions.map((t) => [t.transaction_id, t]));
  const { suggested, planItems } = pairSuggestions(input, unclaimed);
  const transfers = foldTransfers(input.transferSuggestions, unclaimed);
  const noPlan = input.transactions.filter((t) => unclaimed.has(t.transaction_id));
  return {
    suggested,
    transfers,
    offAmount: input.offAmount,
    noPlan,
    noPlanByCategory: groupNoPlanByCategory(noPlan, input),
    planItems,
  };
}

/** One decision per row: the Needs Review heading and the Days tab pill */
export function countNeedsReviewGroups(groups: NeedsReviewGroups, monthEnded = false): number {
  return (
    groups.suggested.length +
    groups.transfers.length +
    groups.offAmount.length +
    groups.noPlan.length +
    (monthEnded ? 0 : groups.planItems.length)
  );
}

/** The one Needs Review count: Home, the Days heading and tab pill, and the month picker all read it; an ended month leaves out its missed plan items (#2677) */
export function countMonthNeedsReview(
  reconciliation: MonthlyReconciliation,
  matchSuggestions: MatchSuggestion[],
  offAmount: OffAmountSurprise[],
  monthEnded = false,
): number {
  return countNeedsReviewGroups(monthGroups(reconciliation, matchSuggestions, offAmount), monthEnded);
}

/** What keeps an ended month from checking in: Needs Review less its plan items never seen, which the month in review lists as missed (#2670) */
export function countMonthToCheckIn(
  reconciliation: MonthlyReconciliation,
  matchSuggestions: MatchSuggestion[],
  offAmount: OffAmountSurprise[],
): number {
  return countMonthNeedsReview(reconciliation, matchSuggestions, offAmount, true);
}

function monthGroups(reconciliation: MonthlyReconciliation, matchSuggestions: MatchSuggestion[], offAmount: OffAmountSurprise[]): NeedsReviewGroups {
  return groupNeedsReview({
    forecasts: reconciliation.unmatched_forecasts,
    transactions: reconciliation.unmatched_transactions,
    suggestions: matchSuggestions,
    transferSuggestions: reconciliation.transfer_suggestions,
    offAmount,
  });
}

// Below this many charges a group budget button saves no clicks over the row buttons (#2557).
export const GROUP_BUDGET_MIN_CHARGES = 3;

// A category header names this many merchants, enough to recognise the group at a glance.
export const TOP_MERCHANTS_SHOWN = 3;

export interface MerchantCount {
  name: string;
  count: number;
}

/** No plan item yet's charges in one category (#2557); a budget offer only where no budget covers them */
export interface NoPlanCategoryGroup {
  category: string;
  uncategorized: boolean;
  transactions: TransactionWithMatch[];
  total: number;
  merchants: MerchantCount[];
  budget?: { category: string };
  parentBudget?: { category: string; subcategories: string[] };
}

export interface NoPlanCategoryContext {
  categories?: CategoryWithPath[];
  /** Categories with a budget this month; it covers their subcategories too */
  budgetedCategories?: string[];
}

const UNCATEGORIZED_LABEL = "Uncategorized";

/** This month's category budgets, delayed or cancelled ones too: a second Set a budget would duplicate them */
export function budgetedCategoriesOf(reconciliation: Pick<MonthlyReconciliation, "forecast_items">): string[] {
  return reconciliation.forecast_items.filter((f) => f.forecast_type === "category").map((f) => f.category);
}

interface CategoryNode {
  parent?: CategoryWithPath;
}

function indexCategories(tree: CategoryWithPath[] = []): Map<string, CategoryNode> {
  const index = new Map<string, CategoryNode>();
  const walk = (nodes: CategoryWithPath[], parent?: CategoryWithPath) => {
    for (const node of nodes) {
      index.set(node.name.toLowerCase(), { parent });
      walk(node.children ?? [], node);
    }
  };
  walk(tree);
  return index;
}

function ancestorsAndSelf(category: string, index: Map<string, CategoryNode>): string[] {
  const names = [category];
  let entry = index.get(category.toLowerCase());
  while (entry?.parent) {
    names.push(entry.parent.name);
    entry = index.get(entry.parent.name.toLowerCase());
  }
  return names;
}

function topMerchants(transactions: TransactionWithMatch[]): MerchantCount[] {
  const counts = new Map<string, MerchantCount>();
  for (const t of transactions) {
    const name = suggestRulePattern(t.description ?? "");
    if (!name) continue;
    const key = name.toLowerCase();
    const entry = counts.get(key) ?? { name, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, TOP_MERCHANTS_SHOWN);
}

function budgetOffers(
  group: NoPlanCategoryGroup,
  index: Map<string, CategoryNode>,
  budgeted: Set<string>,
): Pick<NoPlanCategoryGroup, "budget" | "parentBudget"> {
  if (group.uncategorized || group.transactions.length < GROUP_BUDGET_MIN_CHARGES) return {};
  if (ancestorsAndSelf(group.category, index).some((name) => budgeted.has(name.toLowerCase()))) return {};
  const parent = index.get(group.category.toLowerCase())?.parent;
  return {
    budget: { category: group.category },
    ...(parent && {
      parentBudget: { category: parent.name, subcategories: (parent.children ?? []).map((c) => c.name) },
    }),
  };
}

function byMostCharges(a: NoPlanCategoryGroup, b: NoPlanCategoryGroup): number {
  if (a.uncategorized !== b.uncategorized) return a.uncategorized ? 1 : -1;
  return b.transactions.length - a.transactions.length || Math.abs(b.total) - Math.abs(a.total);
}

/** Splits No plan item yet by category, most charges first, uncategorized last; each charge in exactly one group */
export function groupNoPlanByCategory(
  noPlan: TransactionWithMatch[],
  context: NoPlanCategoryContext = {},
): NoPlanCategoryGroup[] {
  const index = indexCategories(context.categories);
  const budgeted = new Set((context.budgetedCategories ?? []).map((name) => name.toLowerCase()));
  const byCategory = new Map<string, TransactionWithMatch[]>();
  for (const t of noPlan) {
    const category = isUncategorized(t.category) ? UNCATEGORIZED_LABEL : t.category;
    const list = byCategory.get(category) ?? [];
    list.push(t);
    byCategory.set(category, list);
  }
  return [...byCategory.entries()]
    .map(([category, transactions]): NoPlanCategoryGroup => ({
      category,
      uncategorized: isUncategorized(category),
      transactions,
      total: transactions.reduce((sum, t) => sum + t.amount, 0),
      merchants: topMerchants(transactions),
    }))
    .map((group) => ({ ...group, ...budgetOffers(group, index, budgeted) }))
    .sort(byMostCharges);
}
