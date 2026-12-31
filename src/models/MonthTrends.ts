import { AccountType } from "./Account";
import type { BucketSplitShare } from "./WhatIfEffects";

/** Month's trends (#2430): money in, spent, saved, the bucket split, cash at month end and category drift, month by month */

export const MONTH_TRENDS_RANGES = [6, 12, 24] as const;

export type MonthTrendsRange = (typeof MONTH_TRENDS_RANGES)[number];

// A year shows every season's bills once, ahead and behind.
export const DEFAULT_MONTH_TRENDS_RANGE: MonthTrendsRange = 12;

export const MONTH_TRENDS_RANGE_KEY = "month_trends.range";

export const MONTH_TRENDS_ACCOUNT_TYPES_KEY = "month_trends.account_types";

export const DEFAULT_TRENDS_ACCOUNT_TYPES: readonly string[] = [AccountType.CASH, AccountType.CREDIT];

export function parseMonthTrendsRange(value: unknown): MonthTrendsRange | null {
  return MONTH_TRENDS_RANGES.find((range) => String(range) === String(value)) ?? null;
}

export type TrendMonthKind = "past" | "current" | "ahead";

// Money in: income categories on the account types counted (#2698), no transfers. Spent: Needs + Wants on them, when the card is used. Saved: the difference.
export interface MoneyFlows {
  moneyIn: number;
  spent: number;
  saved: number;
  // Saved as a percent of money in; null with no money in.
  savingsRate: number | null;
}

export interface BucketShare {
  bucket: string;
  amount: number;
  // Percent of money in; null with no money in.
  share: number | null;
  colorCode?: string;
}

export interface TrendMonth {
  month: string;
  kind: TrendMonthKind;
  // Null ahead, and for a month with no money in or out; this month's is so far.
  actual: MoneyFlows | null;
  // Year › Charges' figures for the month: the recurring plan, Savings-bucket items counted as saved.
  plan: MoneyFlows;
  split: { actual: BucketShare[] | null; plan: BucketShare[] };
  // Past months from balances, this month and ahead from the plan (Home's figure); null before any balance.
  cashAtEnd: number | null;
}

export interface BucketLine {
  bucket: string;
  line: number;
  colorCode?: string;
}

export type DriftKind = "over" | "under" | "unplanned";

export interface DriftMonth {
  month: string;
  actual: number;
  plan: number;
}

/** A Needs or Wants category off its plan line, or spent on with no plan line, every month of a run */
export interface CategoryDrift {
  category: string;
  bucket: string;
  kind: DriftKind;
  // Averages a month over the run.
  average: number;
  plan: number;
  gap: number;
  monthsRunning: number;
  since: string;
  months: DriftMonth[];
}

export interface CategoryMonth {
  month: string;
  // Null ahead, and for a month with no money in or out.
  actual: number | null;
  plan: number;
}

// Update moves the category's monthly plan line to its average; Add plans an unplanned category at its average.
export type PlanLineAction = "update" | "add";

/** A Needs or Wants category month by month, the months side by side (#2432) */
export interface CategoryTrend {
  category: string;
  bucket: string;
  months: CategoryMonth[];
  // Over the full months behind; null with fewer than two or nothing spent.
  steady: boolean | null;
  drift: CategoryDrift | null;
  action: PlanLineAction | null;
  // The line Update plan opens on Plan items (#2464).
  planLineId?: number;
}

/** A parent category over its children, months and drift rolled up; a lone category stands as itself with no children (#2767) */
export interface CategoryGroup extends CategoryTrend {
  children: CategoryTrend[];
}

export type CellMark = "over" | "under";

// $50 a month keeps a variable category's ordinary swing out (the sample's Fuel runs $29–$53 under) and a stale plan line in.
export const CELL_MARK_MIN = 50;

/** Over or under the plan by the mark's dollars; a month with no data is unmarked */
export function cellMark(actual: number | null, plan: number): CellMark | null {
  if (actual === null) return null;
  if (actual - plan >= CELL_MARK_MIN) return "over";
  return plan - actual >= CELL_MARK_MIN ? "under" : null;
}

export type TrendReadingKind ="spending" | "saved" | "moneyIn" | "split" | "dip" | "cash";

/** One trend said in words, with the figure it rests on */
export interface TrendReading {
  kind: TrendReadingKind;
  text: string;
  amount: number;
  monthsRunning: number | null;
  since: string | null;
  // The month a one-month reading is about (a dip).
  month: string | null;
}

export interface MonthTrends {
  range: MonthTrendsRange;
  thisMonth: string;
  months: TrendMonth[];
  lines: BucketLine[];
  drift: CategoryDrift[];
  categories: CategoryTrend[];
  groups: CategoryGroup[];
  readings: TrendReading[];
  // Null with no budget rule or no full month in the range.
  wants: WantsWhereItGoes | null;
  accountTypes: string[];
}

export interface PlannedFlows {
  moneyIn: number;
  spent: number;
}

/** One month of a year's figures: what happened, the plan, and what the year counts for it */
export interface YearFigureMonth {
  month: string;
  kind: TrendMonthKind;
  actual: MoneyFlows | null;
  plan: MoneyFlows;
  // The plan not yet come: all of it ahead, what this month's actuals haven't reached yet, none behind.
  stillPlanned: PlannedFlows;
  // Actuals behind, this month's so far plus what is still planned, the plan ahead.
  counted: MoneyFlows;
  // What happened behind and this month so far, the plan ahead; null with no budget rule or nothing behind (#2485).
  split?: BucketShare[] | null;
}

/** A year's money in, spent and saved: actuals to date plus the plan still to come (#2482, #2484) */
export interface YearFigures {
  year: number;
  thisMonth: string;
  months: YearFigureMonth[];
  soFar: MoneyFlows;
  stillPlanned: PlannedFlows;
  total: MoneyFlows;
  // The whole year's plan, to say how the year ends against it.
  plan: MoneyFlows;
  // The counted year's Needs, Wants and Savings against their standards; empty with no budget rule (#2485).
  split: BucketSplitShare[];
}

// Merchants named per Wants category on Month's Where it goes; the rest fold into Other, so the list stays scannable at 390 wide (#2581).
export const WANTS_MERCHANTS_SHOWN = 5;

export interface WantsMerchant {
  name: string;
  amount: number;
  // The merchants past the top ones, summed.
  other: boolean;
}

export interface WantsCategory {
  category: string;
  amount: number;
  // Percent of the month's Wants.
  share: number;
  // A month on average over the range's full months, and the month against it.
  average: number;
  change: number;
  // Null when the full months had no Wants.
  averageShare: number | null;
  shareChange: number | null;
  // Empty on a parent row, whose children carry the merchants.
  merchants: WantsMerchant[];
  // A parent category's Wants children, largest first; empty for a row that stands alone (#2697).
  children: WantsCategory[];
}

/** Where a full month's Wants went: by parent category, largest first, each category with its top merchants (#2581, #2697) */
export interface WantsWhereItGoes {
  month: string;
  // The range's full months the averages read.
  months: string[];
  total: number;
  categories: WantsCategory[];
}
