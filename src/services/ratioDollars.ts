import type { BudgetRatioSummary } from "../models/BudgetRatio";
import { bucketKey, bucketRank } from "../models/Bucket";
import type { RatioDollars, RatioGapReading } from "../models/RatioView";

type Ratio = BudgetRatioSummary["ratios"][number];

// Within a dollar of target reads as on target, so rounding never names a gap.
const ON_TARGET_DOLLARS = 1;

const cents = (value: number) => Math.round(value * 100) / 100;

function amountOf(summary: BudgetRatioSummary, ratio: Ratio): number {
  const stored = summary.actualAmounts?.[ratio.categoryName.toLowerCase()];
  return stored ?? (ratio.actualPercentage / 100) * summary.averageIncome;
}

// Shares are taken of the buckets' sum (unassigned income sits in Savings), so dollars use the same total.
function totalOf(summary: BudgetRatioSummary): number {
  return summary.ratios.reduce((sum, ratio) => sum + amountOf(summary, ratio), 0);
}

function byKey(summary: BudgetRatioSummary | null): Map<string, Ratio> {
  return new Map((summary?.ratios ?? []).map((ratio) => [bucketKey(ratio.categoryName), ratio]));
}

function actualPart(summary: BudgetRatioSummary, ratio: Ratio | undefined, total: number) {
  if (!ratio) return { actual: 0, actualShare: 0, spent: 0, pending: 0 };
  const actual = amountOf(summary, ratio);
  const pending = Math.min(actual, ((ratio.pendingPercentage ?? 0) / 100) * total);
  return { actual: cents(actual), actualShare: Math.round(ratio.actualPercentage), spent: cents(actual - pending), pending: cents(pending) };
}

function planPart(summary: BudgetRatioSummary, ratio: Ratio | undefined) {
  if (!ratio) return { plan: 0, planShare: 0 };
  return { plan: cents(amountOf(summary, ratio)), planShare: Math.round(ratio.actualPercentage) };
}

/** Per bucket, Needs first: target, plan and actual in dollars on the same basis as the card's shares (#2201) */
export function ratioDollars(forecast: BudgetRatioSummary | null, current: BudgetRatioSummary | null): RatioDollars[] {
  const plans = byKey(forecast);
  const actuals = byKey(current);
  const basis = current ?? forecast;
  if (!basis) return [];
  const total = totalOf(basis);
  const buckets = [...new Map([...plans, ...actuals]).entries()].sort(([a], [b]) => bucketRank(a) - bucketRank(b));
  return buckets.map(([key, ratio]) => {
    const target = cents((ratio.targetPercentage / 100) * total);
    const plan = forecast ? planPart(forecast, plans.get(key)) : null;
    const actual = current ? actualPart(current, actuals.get(key), total) : null;
    return {
      bucket: ratio.categoryName,
      colorCode: ratio.colorCode,
      targetPercentage: Math.round(ratio.targetPercentage),
      target,
      plan: plan?.plan ?? null,
      planShare: plan?.planShare ?? null,
      planGap: plan ? cents(plan.plan - target) : null,
      actual: actual?.actual ?? null,
      actualShare: actual?.actualShare ?? null,
      spent: actual?.spent ?? null,
      pending: actual?.pending ?? null,
      gap: actual ? cents(actual.actual - target) : null,
      gapPoints: actual ? actual.actualShare - Math.round(ratio.targetPercentage) : null,
    };
  });
}

/** The bucket furthest from target in dollars, and how much of that the plan already explains; null when all are on target */
export function largestRatioGap(rows: RatioDollars[]): RatioGapReading | null {
  const measured = rows.filter((row) => row.gap !== null && Math.abs(row.gap) >= ON_TARGET_DOLLARS);
  if (measured.length === 0) return null;
  const row = measured.reduce((a, b) => (Math.abs(b.gap ?? 0) > Math.abs(a.gap ?? 0) ? b : a));
  const gap = row.gap ?? 0;
  return {
    bucket: row.bucket,
    gap,
    planGap: row.planGap,
    spendingGap: row.planGap === null ? null : cents(gap - row.planGap),
    savings: bucketKey(row.bucket) === "savings",
  };
}
