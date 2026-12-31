import { addMonths } from "../utils/dateUtils";
import { round, roundMoney } from "../utils/moneyUtils";
import { largestCategories } from "./monthMixForecast";
import { INCOME_BAND_PREFERENCE, needsBenchmarkForBand } from "./incomeBand";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { UserPreferenceService } from "./UserPreferenceService";

// One month is noise (a bonus, a holiday, a quarterly bill); three is the shortest run that survives one anomaly.
export const NEEDS_FIRST_STREAK_MONTHS = 3;

export const NEEDS_FIRST_DISMISSED_PREFERENCE = "needs_first_dismissed";

export interface NeedsMonth {
  month: string;
  income: number;
  needs: number;
}

export interface NeedsPart {
  category: string;
  amount: number;
  share: number;
}

// Needs share of income over the window against the band; dollar figures are the window's average month.
export interface NeedsFirstReading {
  months: string[];
  needsRatio: number;
  benchmark: number;
  needs: number;
  line: number;
  aboveLine: number;
  incomeWhereOnLine: number;
  parts: NeedsPart[];
}

export interface MixPeriodMonths {
  first: string;
  last: string;
}

export function needsFirstWindow(anchor: string): string[] {
  return Array.from({ length: NEEDS_FIRST_STREAK_MONTHS }, (_, i) => addMonths(anchor, i - NEEDS_FIRST_STREAK_MONTHS + 1));
}

// A month still running has rent paid and pay to come, so it never counts; a period all ahead has no actuals to read.
export function needsFirstAnchor({ first, last }: MixPeriodMonths, currentMonth: string): string | null {
  if (first > currentMonth) return null;
  const lastComplete = addMonths(currentMonth, -1);
  return last < lastComplete ? last : lastComplete;
}

function shareOf(part: number, whole: number): number {
  return round((part / whole) * 100, 1);
}

// The band is published to one decimal, so the share is compared at the same precision.
function isAboveBand({ income, needs }: NeedsMonth, benchmark: number): boolean {
  return income > 0 && shareOf(needs, income) > benchmark;
}

export function needsAboveBandEveryMonth(months: NeedsMonth[], benchmark: number): boolean {
  return months.length >= NEEDS_FIRST_STREAK_MONTHS && months.every((month) => isAboveBand(month, benchmark));
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// Parts are shares of their own total, so they never disagree with each other.
function needsParts(needsCategories: Array<{ category: string; amount: number }>): NeedsPart[] {
  const total = sum(needsCategories.map((row) => row.amount).filter((amount) => amount > 0));
  return largestCategories(needsCategories).map((part) => ({ ...part, share: Math.round(shareOf(part.amount, total)) }));
}

export function needsFirstReading(
  months: NeedsMonth[],
  benchmark: number | null,
  needsCategories: Array<{ category: string; amount: number }>,
): NeedsFirstReading | null {
  if (benchmark === null || !needsAboveBandEveryMonth(months, benchmark)) return null;
  const income = sum(months.map((month) => month.income)) / months.length;
  const needs = sum(months.map((month) => month.needs)) / months.length;
  const line = (income * benchmark) / 100;
  return {
    months: months.map((month) => month.month),
    needsRatio: shareOf(needs, income),
    benchmark,
    needs: roundMoney(needs),
    line: roundMoney(line),
    aboveLine: roundMoney(needs - line),
    incomeWhereOnLine: roundMoney((needs * 100) / benchmark),
    parts: needsParts(needsCategories),
  };
}

// One dismissal hides the reading on every horizon page; an unset band means no reading.
export async function loadNeedsFirst(
  preferences: UserPreferenceService,
  budgetRules: BudgetRuleService,
  period: MixPeriodMonths,
  currentMonth: string,
): Promise<NeedsFirstReading | null> {
  const anchor = needsFirstAnchor(period, currentMonth);
  if (!anchor || (await preferences.getPreference(NEEDS_FIRST_DISMISSED_PREFERENCE)) === "true") return null;
  const benchmark = needsBenchmarkForBand(await preferences.getPreference(INCOME_BAND_PREFERENCE));
  return benchmark === null ? null : budgetRules.getNeedsFirstReading(anchor, benchmark);
}

export async function dismissNeedsFirst(preferences: UserPreferenceService): Promise<void> {
  await preferences.setPreference(NEEDS_FIRST_DISMISSED_PREFERENCE, "true");
}
