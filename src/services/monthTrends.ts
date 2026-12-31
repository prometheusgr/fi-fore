import type { MonthlyRuleBreakdown } from "../models/BudgetRule";
import type { BucketSplitShare } from "../models/WhatIfEffects";
import type { YearChargesMonth } from "../models/ProjectionSettings";
import type {
  BucketLine,
  BucketShare,
  CategoryDrift,
  CategoryGroup,
  CategoryMonth,
  CategoryTrend,
  DriftKind,
  DriftMonth,
  MoneyFlows,
  MonthTrendsRange,
  PlannedFlows,
  YearFigureMonth,
  YearFigures,
  PlanLineAction,
  TrendMonth,
  TrendMonthKind,
  TrendReading,
} from "../models/MonthTrends";
import { CELL_MARK_MIN, cellMark } from "../models/MonthTrends";
import type { BucketSpendRow } from "./monthMixForecast";
import { isSavingsBucket, RATIO_READING_MIN_GAP_PTS } from "./monthMixForecast";
import { READING_STREAK_MONTHS } from "./readings";
import { UNPLANNED_RECURRING_MIN_MONTHLY } from "./unplannedRecurring";
import { addMonths, formatMonthDisplay, monthsBetween } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";

// Under $25 a month off plan is one ordinary purchase's wobble, not a trend.
export const SPENDING_ON_PLAN_DOLLARS = 25;
// Category Statistics calls a CV under 0.2 highly predictable; the same line reads "steady".
export const STEADY_CV = 0.2;
// A planned month saving under half the usual planned month stands out; the sample's April ($1,452 of $2,632) does not.
export const DIP_SHARE = 0.5;
// A drift counts the gap a cell is marked at, so a mark and a drift agree.
export const DRIFT_MIN_GAP = CELL_MARK_MIN;
// The same run the Mix's readings count: three months survives one odd month.
export const DRIFT_MIN_MONTHS = READING_STREAK_MONTHS;

const DRIFT_ORDER: Record<DriftKind, number> = { over: 0, unplanned: 1, under: 2 };

/** Half the range looks back to this month and half runs ahead, so the plan's coming months sit beside the months behind */
export function trendWindow(thisMonth: string, range: MonthTrendsRange): string[] {
  const ahead = range / 2;
  const first = addMonths(thisMonth, ahead + 1 - range);
  return Array.from({ length: range }, (_, i) => addMonths(first, i));
}

export function monthKind(month: string, thisMonth: string): TrendMonthKind {
  if (month === thisMonth) return "current";
  return month < thisMonth ? "past" : "ahead";
}

function flows(moneyIn: number, spent: number): MoneyFlows {
  const saved = roundMoney(moneyIn - spent);
  return { moneyIn: roundMoney(moneyIn), spent: roundMoney(spent), saved, savingsRate: moneyIn > 0 ? (saved / moneyIn) * 100 : null };
}

/** Money in is the breakdown's income; spent is every bucket but Savings, Wants holding spending with no bucket */
export function actualFlows(breakdown: MonthlyRuleBreakdown): MoneyFlows {
  const spent = breakdown.rule_categories
    .filter((bucket) => !isSavingsBucket(bucket.rule_category_name))
    .reduce((sum, bucket) => sum + bucket.actual_amount, 0);
  return flows(breakdown.income, spent);
}

export function planFlows(month: Pick<YearChargesMonth, "income" | "spending">): MoneyFlows {
  return flows(month.income, month.spending);
}

const NO_FLOWS: PlannedFlows = { moneyIn: 0, spent: 0 };

function stillPlannedIn(kind: TrendMonthKind, actual: MoneyFlows | null, plan: MoneyFlows): PlannedFlows {
  if (kind === "past") return NO_FLOWS;
  if (kind === "ahead" || !actual) return { moneyIn: plan.moneyIn, spent: plan.spent };
  return { moneyIn: roundMoney(Math.max(0, plan.moneyIn - actual.moneyIn)), spent: roundMoney(Math.max(0, plan.spent - actual.spent)) };
}

/** A month as the year counts it: actuals behind, so far plus the plan still to come this month, the plan ahead */
export function yearFigureMonth(month: string, kind: TrendMonthKind, actual: MoneyFlows | null, plan: MoneyFlows): YearFigureMonth {
  const happened = kind === "ahead" || !actual ? NO_FLOWS : actual;
  const stillPlanned = stillPlannedIn(kind, actual, plan);
  return { month, kind, actual, plan, stillPlanned, counted: flows(happened.moneyIn + stillPlanned.moneyIn, happened.spent + stillPlanned.spent) };
}

/** Without a budget rule no actual splits into spent and saved, so a month behind counts its plan */
export function planOnlyMonth(month: string, kind: TrendMonthKind, plan: MoneyFlows): YearFigureMonth {
  return { ...yearFigureMonth(month, kind, null, plan), counted: plan };
}

function sumFlows(rows: PlannedFlows[]): MoneyFlows {
  return flows(
    rows.reduce((sum, row) => sum + row.moneyIn, 0),
    rows.reduce((sum, row) => sum + row.spent, 0),
  );
}

export function yearFiguresOf(year: number, thisMonth: string, months: YearFigureMonth[], split: BucketSplitShare[] = []): YearFigures {
  const stillPlanned = sumFlows(months.map((row) => row.stillPlanned));
  return {
    split,
    year,
    thisMonth,
    months,
    soFar: sumFlows(months.map((row) => (row.kind === "ahead" ? NO_FLOWS : row.actual ?? NO_FLOWS))),
    stillPlanned: { moneyIn: stillPlanned.moneyIn, spent: stillPlanned.spent },
    total: sumFlows(months.map((row) => row.counted)),
    plan: sumFlows(months.map((row) => row.plan)),
  };
}

// Needs and Wants only: Savings is what they leave of money in, so the split's Savings is the year's Saved (#2484).
function spendOf(breakdown: MonthlyRuleBreakdown | null): Map<string, number> {
  const spending = (breakdown?.rule_categories ?? []).filter((bucket) => !isSavingsBucket(bucket.rule_category_name));
  return new Map(spending.map((bucket) => [bucket.rule_category_name, bucket.actual_amount]));
}

// This month's plan still to come, each bucket by what its plan has left, so the buckets add up to the month's counted spending.
function withStillPlanned(actual: Map<string, number>, plan: Map<string, number>, stillSpent: number): Map<string, number> {
  const left = new Map([...plan].map(([bucket, amount]) => [bucket, Math.max(0, amount - (actual.get(bucket) ?? 0))]));
  const totalLeft = [...left.values()].reduce((sum, amount) => sum + amount, 0);
  const buckets = new Set([...actual.keys(), ...plan.keys()]);
  return new Map([...buckets].map((bucket) => [bucket, (actual.get(bucket) ?? 0) + (totalLeft > 0 ? (stillSpent * (left.get(bucket) ?? 0)) / totalLeft : 0)]));
}

/** A month's Needs and Wants as the year counts them: what happened behind, so far plus the plan still to come this month, the plan ahead */
export function countedBucketSpend(row: YearFigureMonth, actual: MonthlyRuleBreakdown | null, plan: MonthlyRuleBreakdown): Map<string, number> {
  if (row.kind === "ahead") return spendOf(plan);
  if (row.kind === "past") return spendOf(actual);
  return withStillPlanned(spendOf(actual), spendOf(plan), row.stillPlanned.spent);
}

/** Bucket amounts summed over months */
export function sumBucketSpend(months: Map<string, number>[]): Map<string, number> {
  const total = new Map<string, number>();
  for (const month of months) for (const [bucket, amount] of month) total.set(bucket, (total.get(bucket) ?? 0) + amount);
  return total;
}

export function splitOf(breakdown: MonthlyRuleBreakdown): BucketShare[] {
  return breakdown.rule_categories.map((bucket) => ({
    bucket: bucket.rule_category_name,
    amount: bucket.actual_amount,
    share: breakdown.income > 0 ? (bucket.actual_amount / breakdown.income) * 100 : null,
    colorCode: bucket.color_code,
  }));
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function coefficientOfVariation(values: number[]): number {
  const average = mean(values);
  if (average === 0) return 0;
  const variance = mean(values.map((value) => (value - average) ** 2));
  return Math.sqrt(variance) / Math.abs(average);
}

function dollars(amount: number): string {
  const whole = Math.round(Math.abs(amount)).toLocaleString("en-US");
  return amount < 0 && Math.round(amount) !== 0 ? `−$${whole}` : `$${whole}`;
}

// A month within the last year reads by name; further back it keeps its year.
function monthWord(month: string, thisMonth: string): string {
  return Math.abs(monthsBetween(thisMonth, month)) < 12 ? formatMonthDisplay(month, "name") : formatMonthDisplay(month, "long");
}

// The months at the end of the list that hold, counted back from the newest.
function trailingRun<T>(items: T[], holds: (item: T) => boolean): T[] {
  let start = items.length;
  while (start > 0 && holds(items[start - 1])) start -= 1;
  return items.slice(start);
}

function runWords(run: { month: string }[], thisMonth: string): string {
  return run.length >= 2 ? ` since ${monthWord(run[0].month, thisMonth)}, ${run.length} months running` : "";
}

interface FullMonth {
  month: string;
  actual: MoneyFlows;
  plan: MoneyFlows;
  split: BucketShare[];
}

function fullMonthsOf(months: TrendMonth[]): FullMonth[] {
  return months.flatMap((row) =>
    row.kind === "past" && row.actual && row.split.actual ? [{ month: row.month, actual: row.actual, plan: row.plan, split: row.split.actual }] : [],
  );
}

function reading(kind: TrendReading["kind"], text: string, amount: number, run?: { month: string }[], month: string | null = null): TrendReading {
  return {
    kind,
    text,
    amount: roundMoney(amount),
    monthsRunning: run ? run.length : null,
    since: run && run.length > 0 ? run[0].month : null,
    month,
  };
}

function spendingReading(full: FullMonth[], thisMonth: string): TrendReading {
  const gaps = full.map((m) => ({ month: m.month, gap: m.actual.spent - m.plan.spent }));
  const average = mean(gaps.map((g) => g.gap));
  if (Math.abs(average) < SPENDING_ON_PLAN_DOLLARS) {
    return reading("spending", `Spending within ${dollars(SPENDING_ON_PLAN_DOLLARS)} a month of plan.`, average, []);
  }
  const run = trailingRun(gaps, (g) => Math.sign(g.gap) === Math.sign(average));
  const direction = average > 0 ? "above" : "below";
  return reading("spending", `Spending about ${dollars(average)} a month ${direction} plan${runWords(run, thisMonth)}.`, average, run);
}

function percentRange(values: number[]): string {
  const low = Math.round(Math.min(...values));
  const high = Math.round(Math.max(...values));
  return low === high ? `${low}%` : `${low}–${high}%`;
}

function savedReading(full: FullMonth[]): TrendReading {
  const saved = full.map((m) => m.actual.saved);
  const average = mean(saved);
  if (average <= 0) return reading("saved", `Spending runs about ${dollars(-average)} a month past money in.`, average);
  const rates = full.flatMap((m) => (m.actual.savingsRate === null ? [] : [m.actual.savingsRate]));
  const share = rates.length ? `, ${percentRange(rates)} of money in` : "";
  const head = coefficientOfVariation(saved) < STEADY_CV ? "Savings steady at" : "Savings vary around";
  return reading("saved", `${head} ${dollars(average)} a month${share}.`, average);
}

function moneyInReading(full: FullMonth[]): TrendReading {
  const moneyIn = full.map((m) => m.actual.moneyIn);
  const average = mean(moneyIn);
  const head = coefficientOfVariation(moneyIn) < STEADY_CV ? "Money in steady at" : "Money in varies around";
  return reading("moneyIn", `${head} ${dollars(average)} a month.`, average);
}

function bucketGaps(full: FullMonth[], line: BucketLine) {
  return full.map((m) => {
    const share = m.split.find((bucket) => bucket.bucket === line.bucket)?.share ?? null;
    return { month: m.month, share, gap: share === null ? 0 : share - line.line };
  });
}

function splitReading(full: FullMonth[], lines: BucketLine[], thisMonth: string): TrendReading | null {
  const candidates = lines.map((line) => {
    const gaps = bucketGaps(full, line);
    return { line, gaps, average: mean(gaps.map((g) => g.gap)), share: mean(gaps.map((g) => g.share ?? 0)) };
  });
  const furthest = candidates.reduce((best, c) => (Math.abs(c.average) > Math.abs(best.average) ? c : best), candidates[0]);
  if (!furthest || Math.abs(furthest.average) < RATIO_READING_MIN_GAP_PTS) return null;
  const side = Math.sign(furthest.average);
  const run = trailingRun(furthest.gaps, (g) => Math.sign(g.gap) === side && Math.abs(g.gap) >= RATIO_READING_MIN_GAP_PTS);
  const direction = side > 0 ? "above" : "below";
  const text = `${furthest.line.bucket} at ${Math.round(furthest.share)}% of money in, ${direction} the ${furthest.line.line}% line${runWords(run, thisMonth)}.`;
  return reading("split", text, furthest.average, run);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function dipReading(months: TrendMonth[], thisMonth: string): TrendReading | null {
  const ahead = months.filter((row) => row.kind === "ahead");
  if (ahead.length === 0) return null;
  const usual = median(ahead.map((row) => row.plan.saved));
  const lowest = ahead.reduce((low, row) => (row.plan.saved < low.plan.saved ? row : low), ahead[0]);
  if (usual <= 0 || lowest.plan.saved >= DIP_SHARE * usual) return null;
  const name = monthWord(lowest.month, thisMonth);
  const text =
    lowest.plan.saved >= 0
      ? `${name} dips to ${dollars(lowest.plan.saved)} saved in the plan.`
      : `${name}'s plan spends ${dollars(-lowest.plan.saved)} more than comes in.`;
  return reading("dip", text, lowest.plan.saved, undefined, lowest.month);
}

function cashReading(months: TrendMonth[], thisMonth: string): TrendReading | null {
  const ahead = months.filter((row) => row.kind !== "past" && row.cashAtEnd !== null);
  if (ahead.length < 2) return null;
  const [first, last] = [ahead[0], ahead[ahead.length - 1]];
  const text = `Cash at month end goes from ${dollars(first.cashAtEnd!)} in ${monthWord(first.month, thisMonth)} to ${dollars(last.cashAtEnd!)} in ${monthWord(last.month, thisMonth)}.`;
  return reading("cash", text, last.cashAtEnd! - first.cashAtEnd!, undefined, last.month);
}

/** One reading per trend, from the full months behind and the planned months ahead; none behind, only the plan's */
export function trendReadings(months: TrendMonth[], lines: BucketLine[], thisMonth: string): TrendReading[] {
  const full = fullMonthsOf(months);
  const behind = full.length > 0 ? [spendingReading(full, thisMonth), savedReading(full), moneyInReading(full), splitReading(full, lines, thisMonth)] : [];
  return [...behind, dipReading(months, thisMonth), cashReading(months, thisMonth)].filter((r): r is TrendReading => r !== null);
}

function driftKindOf({ actual, plan }: DriftMonth): DriftKind | null {
  if (plan === 0) return actual > 0 ? "unplanned" : null;
  if (actual - plan >= DRIFT_MIN_GAP) return "over";
  return plan - actual >= DRIFT_MIN_GAP ? "under" : null;
}

function spendByCategory(rows: (BucketSpendRow & { month: string })[]): Map<string, { bucket: string; byMonth: Map<string, number> }> {
  const categories = new Map<string, { bucket: string; byMonth: Map<string, number> }>();
  for (const row of rows) {
    if (isSavingsBucket(row.bucket)) continue;
    const entry = categories.get(row.category) ?? { bucket: row.bucket, byMonth: new Map() };
    entry.byMonth.set(row.month, (entry.byMonth.get(row.month) ?? 0) + row.amount);
    categories.set(row.category, entry);
  }
  return categories;
}

function driftOf(category: string, bucket: string, months: DriftMonth[]): CategoryDrift | null {
  const kind = months.length ? driftKindOf(months[months.length - 1]) : null;
  if (!kind) return null;
  const run = trailingRun(months, (m) => driftKindOf(m) === kind);
  if (run.length < DRIFT_MIN_MONTHS) return null;
  const average = roundMoney(mean(run.map((m) => m.actual)));
  if (kind === "unplanned" && average < UNPLANNED_RECURRING_MIN_MONTHLY) return null;
  const plan = roundMoney(mean(run.map((m) => m.plan)));
  return { category, bucket, kind, average, plan, gap: roundMoney(average - plan), monthsRunning: run.length, since: run[0].month, months: run };
}

/** Needs and Wants categories off their plan line, or spent on with none, every one of the latest full months */
export function categoryDrift(
  fullMonths: string[],
  actualRows: (BucketSpendRow & { month: string })[],
  planRows: (BucketSpendRow & { month: string })[],
): CategoryDrift[] {
  const actual = spendByCategory(actualRows);
  const plan = spendByCategory(planRows);
  const names = new Set([...actual.keys(), ...plan.keys()]);
  const drift = [...names].flatMap((category) => {
    const months = fullMonths.map((month) => ({
      month,
      actual: roundMoney(actual.get(category)?.byMonth.get(month) ?? 0),
      plan: roundMoney(plan.get(category)?.byMonth.get(month) ?? 0),
    }));
    const found = driftOf(category, actual.get(category)?.bucket ?? plan.get(category)!.bucket, months);
    return found ? [found] : [];
  });
  return drift.sort((a, b) => DRIFT_ORDER[a.kind] - DRIFT_ORDER[b.kind] || Math.abs(b.gap) - Math.abs(a.gap) || a.category.localeCompare(b.category));
}

export { CELL_MARK_MIN, cellMark };

type MonthWithActual = Pick<TrendMonth, "month" | "kind" | "actual">;

function steadiness(months: CategoryMonth[], full: Set<string>): boolean | null {
  const values = months.filter((m) => full.has(m.month)).map((m) => m.actual ?? 0);
  if (values.length < 2 || mean(values) === 0) return null;
  return coefficientOfVariation(values) < STEADY_CV;
}

function actionFor(drift: CategoryDrift | null, updatable: Set<string>): PlanLineAction | null {
  if (!drift) return null;
  if (drift.kind === "unplanned") return "add";
  return updatable.has(drift.category) ? "update" : null;
}

function typicalSpend(row: CategoryTrend, full: Set<string>): number {
  const behind = row.months.filter((m) => full.has(m.month)).map((m) => m.actual ?? 0);
  return behind.length ? mean(behind) : mean(row.months.map((m) => m.plan));
}

/** A row per Needs and Wants category over the window, Needs first and the bigger spend first; `updatable` names categories with one monthly plan line to move */
export function categoryTrends(
  months: MonthWithActual[],
  actualRows: (BucketSpendRow & { month: string })[],
  planRows: (BucketSpendRow & { month: string })[],
  lines: BucketLine[],
  drift: CategoryDrift[],
  updatable: Set<string>,
): CategoryTrend[] {
  const actual = spendByCategory(actualRows);
  const plan = spendByCategory(planRows);
  const full = new Set(months.filter((m) => m.kind === "past" && m.actual !== null).map((m) => m.month));
  const hasData = new Set(months.filter((m) => m.actual !== null).map((m) => m.month));
  const names = [...new Set([...actual.keys(), ...plan.keys()])];
  const rows = names.map((category) => {
    const rowMonths = months.map(({ month }) => ({
      month,
      actual: hasData.has(month) ? roundMoney(actual.get(category)?.byMonth.get(month) ?? 0) : null,
      plan: roundMoney(plan.get(category)?.byMonth.get(month) ?? 0),
    }));
    const found = drift.find((d) => d.category === category) ?? null;
    const bucket = actual.get(category)?.bucket ?? plan.get(category)!.bucket;
    return { category, bucket, months: rowMonths, steady: steadiness(rowMonths, full), drift: found, action: actionFor(found, updatable) };
  });
  const order = (bucket: string) => {
    const index = lines.findIndex((line) => line.bucket === bucket);
    return index < 0 ? lines.length : index;
  };
  return rows
    .filter((row) => row.months.some((m) => (m.actual ?? 0) !== 0 || m.plan !== 0))
    .sort((a, b) => order(a.bucket) - order(b.bucket) || typicalSpend(b, full) - typicalSpend(a, full) || a.category.localeCompare(b.category));
}

function rolledUpMonths(members: CategoryTrend[]): CategoryMonth[] {
  return members[0].months.map(({ month }, i) => {
    const cells = members.map((member) => member.months[i]);
    const hasActual = cells.some((cell) => cell.actual !== null);
    return {
      month,
      actual: hasActual ? roundMoney(cells.reduce((sum, cell) => sum + (cell.actual ?? 0), 0)) : null,
      plan: roundMoney(cells.reduce((sum, cell) => sum + cell.plan, 0)),
    };
  });
}

function groupOf(parent: string, members: CategoryTrend[], full: Set<string>): CategoryGroup {
  if (members.length === 1 && members[0].category === parent) return { ...members[0], children: [] };
  const months = rolledUpMonths(members);
  const behind = months.filter((m) => full.has(m.month)).map(({ month, actual, plan }) => ({ month, actual: actual ?? 0, plan }));
  const bucket = members[0].bucket;
  return { category: parent, bucket, months, steady: steadiness(months, full), drift: behind.length ? driftOf(parent, bucket, behind) : null, action: null, children: members };
}

/** Each category under its parent just below Expense: months and drift rolled up, children kept with their own plan-line action; a lone category stands as itself (#2767) */
export function groupCategoryTrends(rows: CategoryTrend[], parents: ReadonlyMap<string, string>, months: MonthWithActual[], lines: BucketLine[]): CategoryGroup[] {
  const full = new Set(months.filter((m) => m.kind === "past" && m.actual !== null).map((m) => m.month));
  const members = new Map<string, { parent: string; rows: CategoryTrend[] }>();
  for (const row of rows) {
    const parent = parents.get(row.category) ?? row.category;
    const key = `${row.bucket}\u0000${parent}`;
    const entry = members.get(key) ?? { parent, rows: [] };
    entry.rows.push(row);
    members.set(key, entry);
  }
  const order = (bucket: string) => {
    const index = lines.findIndex((line) => line.bucket === bucket);
    return index < 0 ? lines.length : index;
  };
  return [...members.values()]
    .map((entry) => groupOf(entry.parent, entry.rows, full))
    .sort((a, b) => order(a.bucket) - order(b.bucket) || typicalSpend(b, full) - typicalSpend(a, full) || a.category.localeCompare(b.category));
}
