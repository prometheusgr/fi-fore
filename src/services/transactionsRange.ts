import { bucketKey } from "../models/Bucket";
import { countsAsIncome, isUncategorized } from "../utils/CategoryClassificationUtils";
import { SHOW_GROUPS, type ShowCounts, type ShowGroup, type TransactionStatus, type TransactionStatusKind } from "../models/TransactionStatus";

/** A filtered row as the Show chips and the range line read it */
export interface RangeRow {
  id: number;
  date: string;
  amount: number;
  category: string;
  transfer_id?: number | null;
  effective_rule_category_name?: string;
}

export interface RangeTotals {
  count: number;
  from: string | null;
  to: string | null;
  moneyIn: number;
  moneyOut: number;
}

const GROUP_OF: Record<TransactionStatusKind, ShowGroup> = {
  "needs-review": "needs-review",
  suggested: "needs-review",
  "transfer-suggested": "needs-review",
  "not-in-plan": "not-in-plan",
  matched: "matched",
  budget: "budget",
  transfer: "transfer",
};

// Spent is every bucket but these, as Month's trends count it (#2430): Savings is money kept, Ignore is left out.
const NOT_SPENT_BUCKETS = new Set(["savings", "ignore"]);

const cents = (value: number): number => Math.round(value * 100) / 100;

/** The Show chip a status tag counts under */
export function showGroupOf(status: TransactionStatus | undefined): ShowGroup | undefined {
  return status ? GROUP_OF[status.kind] : undefined;
}

export function countByShow(rows: RangeRow[], statuses: Map<number, TransactionStatus>): ShowCounts {
  const counts = Object.fromEntries([["all", rows.length], ...SHOW_GROUPS.map((group) => [group, 0])]) as ShowCounts;
  for (const row of rows) {
    const group = showGroupOf(statuses.get(row.id));
    if (group) counts[group] += 1;
  }
  return counts;
}

export function rowsShown<T extends RangeRow>(rows: T[], statuses: Map<number, TransactionStatus>, show: ShowGroup | undefined): T[] {
  if (!show) return rows;
  return rows.filter((row) => showGroupOf(statuses.get(row.id)) === show);
}

// Spending with no bucket sits in Wants and a row with no category in no bucket, as in Month's breakdown (#1404).
function isSpent(row: RangeRow): boolean {
  if (isUncategorized(row.category)) return false;
  const bucket = row.effective_rule_category_name;
  if (bucket === undefined) return row.amount < 0;
  return !NOT_SPENT_BUCKETS.has(bucketKey(bucket));
}

/** Money in is income on every account and money out is spending, as Month's trends count them (#2430); transfers count in neither */
export function rangeTotals(rows: RangeRow[], incomeCategories: Set<string>): RangeTotals {
  let moneyIn = 0;
  let moneyOut = 0;
  for (const row of rows) {
    if (row.transfer_id != null) continue;
    if (countsAsIncome(row.category, row.amount, incomeCategories)) moneyIn += row.amount;
    else if (isSpent(row)) moneyOut += row.amount;
  }
  const dates = rows.map((row) => row.date).sort();
  return { count: rows.length, from: dates[0] ?? null, to: dates.at(-1) ?? null, moneyIn: cents(moneyIn), moneyOut: cents(moneyOut) };
}
