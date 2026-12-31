import type { PlanBucketing } from "../models/BudgetRule";
import type { BucketSplitShare } from "../models/WhatIfEffects";
import type { SplitReading, YearSplitRow } from "../models/YearPage";
import { addAmount, emptyTotals, lineKind, splitOf, type SplitLine } from "./whatIfEffects";
import { isSavingsBucket } from "./monthMixForecast";
import { incomeGrowth, spendingGrowth, type GrowthRates } from "./projectionGrowth";

// The projection's growth: income grown, spending inflated, planned Savings flat (#1822).
function growthOf(line: SplitLine, bucketing: PlanBucketing, settings: GrowthRates, yearIndex: number): number {
  const kind = lineKind(line, bucketing);
  if (kind?.kind === "income") return incomeGrowth(settings, yearIndex);
  if (kind && !isSavingsBucket(kind.bucket)) return spendingGrowth(settings, yearIndex);
  return 1;
}

/** A plan year's split, its lines by category, grown `yearIndex` years as the projection grows them, read as What-if reads its month */
export function planYearSplit(plan: Record<string, number>, bucketing: PlanBucketing, settings: GrowthRates, yearIndex: number, onInvestment: Record<string, number> = {}): BucketSplitShare[] {
  const totals = Object.entries(plan).reduce((sum, [category, all]) => {
    const amount = bucketing.categories.has(category) ? all : all - (onInvestment[category] ?? 0);
    const line = { category, amount };
    return addAmount(sum, line, amount * growthOf(line, bucketing, settings, yearIndex), bucketing);
  }, emptyTotals());
  return splitOf(totals, bucketing);
}

/** A counted year's split: each bucket's spending over money in, Savings what Needs and Wants leave or its own if more */
export function yearSplitOf(moneyIn: number, spendByBucket: Map<string, number>, lines: PlanBucketing["lines"]): BucketSplitShare[] {
  return splitOf({ income: moneyIn, spend: spendByBucket }, { lines });
}

function isOutside(share: BucketSplitShare): boolean {
  if (share.share === null) return false;
  const rounded = Math.round(share.share);
  return isSavingsBucket(share.bucket) ? rounded < share.line : rounded > share.line;
}

function shareAt(rows: YearSplitRow[], index: number, bucket: string): number {
  return Math.round(rows[index].split.find((s) => s.bucket === bucket)?.share ?? 0);
}

/** The first bucket, by year then bucket order, to sit outside its standard, and where it ends; or that none does */
export function splitReading(rows: YearSplitRow[]): SplitReading | null {
  const read = rows.filter((row) => row.split.some((s) => s.share !== null));
  if (read.length === 0) return null;
  const last = read.length - 1;
  for (let i = 0; i < read.length; i++) {
    const outside = read[i].split.find(isOutside);
    if (!outside) continue;
    const { bucket, line } = outside;
    return {
      kind: "outside",
      bucket,
      line,
      isFloor: isSavingsBucket(bucket),
      already: i === 0,
      from: { year: read[i].year, share: shareAt(read, i, bucket) },
      last: { year: read[last].year, share: shareAt(read, last, bucket) },
    };
  }
  return { kind: "within", lines: read[last].split.map(({ bucket, line }) => ({ bucket, line })), lastYear: read[last].year };
}
