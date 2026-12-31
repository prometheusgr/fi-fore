import type { PlanBucketing } from "../models/BudgetRule";
import type { ForecastItem } from "../models/Forecast";
import { countsAsWantsWhenUnmapped } from "../models/UnmappedPlan";
import type { BucketSplitShare, NetWorthAt } from "../models/WhatIfEffects";
import { forecastAppliesToMonth, occurrencesPerYear } from "../utils/forecastApplicability";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { isSavingsBucket } from "./monthMixForecast";

// A what-if's line with the months its what-if runs.
export interface WhatIfLine {
  item: ForecastItem;
  startMonth: string;
  endMonth: string | null;
}

// An average month's money in and spending by bucket.
export interface MonthTotals {
  income: number;
  spend: Map<string, number>;
}

const isRecurring = (item: ForecastItem) => item.frequency !== "once";

/** A line's amount in an average month while it runs, by its frequency */
export function monthlyAmount(item: ForecastItem): number {
  return isRecurring(item) ? (item.amount * occurrencesPerYear(item)) / 12 : 0;
}

/** What the recurring lines add a month while they run; below 0 they take */
export function monthlyOf(lines: WhatIfLine[]): number {
  return roundMoney(lines.reduce((sum, line) => sum + monthlyAmount(line.item), 0));
}

/** One-time lines, as money paid */
export function upFrontOf(lines: WhatIfLine[]): number {
  return roundMoney(-lines.filter((line) => !isRecurring(line.item)).reduce((sum, line) => sum + line.item.amount, 0));
}

/** The month every recurring line has started */
export function runsFrom(lines: WhatIfLine[]): string | null {
  const latest = (a: string, b: string) => (a > b ? a : b);
  const starts = lines.filter((line) => isRecurring(line.item)).map((line) => latest(line.item.target_month ?? "", line.startMonth));
  return starts.length ? starts.reduce(latest) : null;
}

/** The first month from the last money up front on when the lines' running total is $0 or more, up to `lastMonth` */
export function paybackMonth(lines: WhatIfLine[], lastMonth: string): string | null {
  if (upFrontOf(lines) <= 0) return null;
  const lastCost = lines.filter((line) => !isRecurring(line.item)).map((line) => line.item.target_month ?? line.startMonth).sort().pop()!;
  let running = 0;
  for (let month = lines.map((line) => line.startMonth).sort()[0]; month <= lastMonth; month = addMonths(month, 1)) {
    running += lines.reduce((sum, line) => (forecastAppliesToMonth(line.item, month, line.startMonth, line.endMonth) ? sum + line.item.amount : sum), 0);
    if (month >= lastCost && running >= 0) return month;
  }
  return null;
}

export type LineKind = { kind: "income" } | { kind: "bucket"; bucket: string } | null;

// A plan line as the split reads it: its category and signed amount.
export type SplitLine = Pick<ForecastItem, "category" | "amount"> & { account_type?: string | null };

// Income by category, as the plan ratio reads it; a category fi-fore doesn't know is income when it comes in, else the fallback bucket.
export function lineKind(item: SplitLine, bucketing: PlanBucketing): LineKind {
  const known = bucketing.categories.get(item.category);
  if (known ? known.isIncome : item.amount > 0) return { kind: "income" };
  if (!known && !countsAsWantsWhenUnmapped(item.account_type)) return null;
  const bucket = known ? known.bucket : bucketing.fallback;
  return bucket ? { kind: "bucket", bucket } : null;
}

export function emptyTotals(): MonthTotals {
  return { income: 0, spend: new Map() };
}

/** Totals with `amount` of the item added: money in, or spending in its bucket, a line coming in lowering it */
export function addAmount(totals: MonthTotals, item: SplitLine, amount: number, bucketing: PlanBucketing): MonthTotals {
  const kind = lineKind(item, bucketing);
  if (!kind) return totals;
  if (kind.kind === "income") return { ...totals, income: totals.income + amount };
  const spend = new Map(totals.spend);
  spend.set(kind.bucket, (spend.get(kind.bucket) ?? 0) - amount);
  return { ...totals, spend };
}

/** Totals with each recurring line added by its average month */
export function withLines(totals: MonthTotals, lines: WhatIfLine[], bucketing: PlanBucketing): MonthTotals {
  return lines.reduce((sum, line) => addAmount(sum, line.item, monthlyAmount(line.item), bucketing), totals);
}

/** Each bucket's share of money in, Savings what's left after Needs and Wants or its own lines if more, as the plan ratio reads it */
export function splitOf(totals: MonthTotals, bucketing: Pick<PlanBucketing, "lines">): BucketSplitShare[] {
  const spendOf = (bucket: string) => totals.spend.get(bucket) ?? 0;
  const spent = bucketing.lines.filter((line) => !isSavingsBucket(line.bucket)).reduce((sum, line) => sum + spendOf(line.bucket), 0);
  return bucketing.lines.map((line) => {
    const amount = isSavingsBucket(line.bucket) ? Math.max(spendOf(line.bucket), totals.income - spent) : spendOf(line.bucket);
    return { bucket: line.bucket, share: totals.income > 0 ? (amount / totals.income) * 100 : null, line: line.line };
  });
}

/** Net worth at each horizon, counted in years from this one */
export function horizonPoints(yearlyNetWorth: Record<number, number>, currentYear: number, horizons: readonly number[]): NetWorthAt[] {
  return horizons.map((years) => ({ year: currentYear + years, netWorth: yearlyNetWorth[currentYear + years] }));
}

export function belowZeroYear(yearlyNetWorth: Record<number, number>): number | null {
  const year = Object.keys(yearlyNetWorth)
    .map(Number)
    .sort((a, b) => a - b)
    .find((y) => yearlyNetWorth[y] < 0);
  return year ?? null;
}

export function roundedYearly(yearlyNetWorth: Record<number, number>): Record<number, number> {
  return Object.fromEntries(Object.entries(yearlyNetWorth).map(([year, value]) => [year, roundMoney(value)]));
}
