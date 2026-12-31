import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { bucketKey } from "../models/Bucket";
import type { RatioBreakdown, RatioBreakdownBucket, RatioBreakdownPart } from "../models/BudgetRatio";

// Half a year shows a bill rising or a season turning; a full year would flatten this month's change.
export const DRILL_IN_TREND_MONTHS = 6;

export interface MonthlyCategorySpend {
  month: string;
  category: string;
  amount: number;
  recurring: number;
}

export function drillInMonths(month: string): string[] {
  return Array.from({ length: DRILL_IN_TREND_MONTHS }, (_, i) => addMonths(month, i - DRILL_IN_TREND_MONTHS + 1));
}

function spendOf(rows: MonthlyCategorySpend[], month: string, category: string, field: "amount" | "recurring"): number {
  return roundMoney(rows.filter((row) => row.month === month && row.category === category).reduce((total, row) => total + row[field], 0));
}

function withDetail(part: RatioBreakdownPart, months: string[], rows: MonthlyCategorySpend[], pendingRecurring: Map<string, number>): RatioBreakdownPart {
  const shown = months[months.length - 1];
  const recurring = spendOf(rows, shown, part.category, "recurring") + (pendingRecurring.get(part.category) ?? 0);
  return {
    ...part,
    trend: months.map((month) => ({ month, amount: spendOf(rows, month, part.category, "amount") })),
    recurring: roundMoney(Math.min(part.amount, Math.max(0, recurring))),
  };
}

// Rows are actual spending already filtered to the bucket; pending is recurring plan still to come this month.
export function drillIn(
  breakdown: RatioBreakdown,
  focus: string,
  month: string,
  rows: MonthlyCategorySpend[],
  pendingRecurring: Map<string, number> = new Map(),
): RatioBreakdown {
  if (!breakdown.buckets.some((bucket) => bucketKey(bucket.bucket) === focus)) return breakdown;
  const months = drillInMonths(month);
  const detailed = (bucket: RatioBreakdownBucket): RatioBreakdownBucket =>
    bucketKey(bucket.bucket) === focus ? { ...bucket, parts: bucket.parts.map((part) => withDetail(part, months, rows, pendingRecurring)) } : bucket;
  return { ...breakdown, focus, buckets: breakdown.buckets.map(detailed) };
}
