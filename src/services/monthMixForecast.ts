import type { CategoryBucket, CategoryBudgetDates, CategorySpend, MonthCategorySpend, MonthlyRuleBreakdown, PendingPlan, TypicalUnplannedLine } from "../models/BudgetRule";
import { bucketKey } from "./defaultCategoryBuckets";
import { roundMoney } from "../utils/moneyUtils";
import { isUncategorized, isUncategorizedDeposit } from "../utils/CategoryClassificationUtils";
import { openItemsStillToCome, PaidPlanSource } from "../utils/paidPlanItems";
import type { GapContributors, MixVerdict } from "../models/BudgetRatio";
import { TYPICAL_UNPLANNED_MIN_MONTHS } from "../models/Forecast";
import { monthProgress } from "../utils/dateUtils";
import { itemOccursInMonth } from "../utils/forecastApplicability";
import { countsAsWantsWhenUnmapped } from "../models/UnmappedPlan";

// Below 3 points the gap is within one grocery run for most households; naming it would be noise (UX.md › Calm vs. alarm).
export const RATIO_READING_MIN_GAP_PTS = 3;

export interface MixGap {
  bucket: string;
  points: number;
  direction: "over" | "under";
}

interface BucketRatio {
  categoryName: string;
  targetPercentage: number;
  actualPercentage: number;
}

type RawGap = MixGap & { raw: number };

function gapsOf(ratios: BucketRatio[]): RawGap[] {
  return ratios
    .map((ratio) => ({ ratio, raw: ratio.actualPercentage - ratio.targetPercentage }))
    .filter(({ raw }) => Math.abs(raw) >= RATIO_READING_MIN_GAP_PTS)
    .map(({ ratio, raw }) => ({
      bucket: ratio.categoryName,
      points: Math.round(Math.abs(raw)),
      direction: raw > 0 ? "over" : "under",
      raw,
    }));
}

function largestOf(gaps: RawGap[]): RawGap | null {
  return gaps.reduce<RawGap | null>(
    (largest, gap) => (!largest || Math.abs(gap.raw) > Math.abs(largest.raw) ? gap : largest),
    null,
  );
}

function toMixGap(gap: RawGap | null): MixGap | null {
  return gap ? { bucket: gap.bucket, points: gap.points, direction: gap.direction } : null;
}

export type { MixLevel, MixVerdict } from "../models/BudgetRatio";

export function isSavingsBucket(name: string): boolean {
  return bucketKey(name) === "savings";
}

// Savings is the bucket you want to exceed; Needs and Wants are the ones you want to stay under.
function isFlagged(gap: MixGap): boolean {
  return isSavingsBucket(gap.bucket) ? gap.direction === "under" : gap.direction === "over";
}

// PRODUCT.md › The ratio: Needs over points at the big levers, so it leads; then Savings under, then Wants over.
const FLAGGED_READING_ORDER = ["needs", "savings", "wants"];

function readingRank(gap: MixGap): number {
  const rank = FLAGGED_READING_ORDER.indexOf(bucketKey(gap.bucket));
  return rank === -1 ? FLAGGED_READING_ORDER.length : rank;
}

function mostImportantOf(gaps: RawGap[]): RawGap | null {
  const topRank = Math.min(...gaps.map(readingRank));
  return largestOf(gaps.filter((gap) => readingRank(gap) === topRank));
}

function describeGap(gap: MixGap): string {
  const savingsAhead = isSavingsBucket(gap.bucket) && gap.direction === "over";
  return `${gap.bucket} is ${gap.points} pts ${savingsAhead ? "above" : gap.direction} target`;
}

function flaggedBadge(gap: MixGap): string {
  return `⚠ ${gap.bucket} ${gap.direction === "over" ? "high" : "low"}`;
}

// Unflagged gaps are good news; only Savings ahead is worth naming, never "Wants is under target".
function goodNewsOf(gaps: RawGap[]): RawGap | null {
  return largestOf(gaps.filter((gap) => isSavingsBucket(gap.bucket) && gap.direction === "over"));
}

// Three names the cause and still reads at a glance.
export const GAP_CONTRIBUTOR_COUNT = 3;

export interface BucketSpendRow {
  category: string;
  bucket: string;
  amount: number;
}

// Savings under has no spending of its own to blame: the largest Needs and Wants spending took its share.
export function drivesBucket(bucket: string, row: BucketSpendRow): boolean {
  if (isSavingsBucket(bucket)) return !isSavingsBucket(row.bucket);
  return bucketKey(row.bucket) === bucketKey(bucket);
}

function drivesGap(gap: MixGap, row: BucketSpendRow): boolean {
  return drivesBucket(gap.bucket, row);
}

export function categoryTotals(rows: Array<Pick<BucketSpendRow, "category" | "amount">>): GapContributors["items"] {
  const byCategory = new Map<string, number>();
  for (const row of rows) byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amount);
  return [...byCategory]
    .map(([category, amount]) => ({ category, amount: roundMoney(amount) }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
}

export function largestCategories(rows: Array<Pick<BucketSpendRow, "category" | "amount">>): GapContributors["items"] {
  return categoryTotals(rows)
    .filter((item) => item.amount > 0)
    .slice(0, GAP_CONTRIBUTOR_COUNT);
}

// The gap the reading leads with, and the categories behind it (#1140).
export function gapContributors(ratios: BucketRatio[], rows: BucketSpendRow[]): GapContributors | null {
  const gap = toMixGap(mostImportantOf(gapsOf(ratios).filter(isFlagged)));
  if (!gap) return null;
  const items = largestCategories(rows.filter((row) => drivesGap(gap, row)));
  return items.length > 0 ? { bucket: gap.bucket, items } : null;
}

// One verdict feeds the Days Your mix reading and the Mix lens status badge (#1051).
export function mixVerdict(ratios: BucketRatio[]): MixVerdict {
  const gaps = gapsOf(ratios);
  const flagged = gaps.filter(isFlagged);
  const leadingFlagged = mostImportantOf(flagged);
  const shown = toMixGap(leadingFlagged ?? goodNewsOf(gaps));
  const reading = shown ? describeGap(shown) : "On target";
  if (!leadingFlagged) return { level: "success", badge: "✓ On Track", reading };
  if (flagged.length === 1) return { level: "warning", badge: flaggedBadge(leadingFlagged), reading };
  return { level: "alert", badge: "⚠ Review spending", reading };
}

function addTo<K>(map: Map<K, number>, key: K, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

// Open plan items less what unmatched charges paid, plus each category budget's unspent remainder.
export function pendingPlanFromReconciliation(
  reconciliation: PaidPlanSource,
  buckets: Map<string, CategoryBucket>,
): PendingPlan {
  const pending: PendingPlan = {
    income: 0,
    spendByRuleCategory: new Map(),
    spendByCategory: new Map(),
    recurringByCategory: new Map(),
    unbucketedSpend: 0,
    spend: 0,
    typicalSpend: 0,
    typical: [],
  };

  const addSpend = (category: string, amount: number, accountType?: string | null) => {
    if (amount <= 0) return;
    const ruleCategoryId = buckets.get(category)?.ruleCategoryId ?? null;
    if (ruleCategoryId === null && !countsAsWantsWhenUnmapped(accountType)) return;
    if (ruleCategoryId === null) pending.unbucketedSpend += amount;
    else addTo(pending.spendByRuleCategory, ruleCategoryId, amount);
    addTo(pending.spendByCategory, category, amount);
    pending.spend += amount;
  };

  for (const { item, stillToCome } of openItemsStillToCome(reconciliation)) {
    if (buckets.get(item.category)?.isIncome || isUncategorizedDeposit(item.category, item.forecasted_amount)) {
      if (item.forecasted_amount > 0) pending.income += stillToCome;
    } else if (item.forecasted_amount < 0) {
      addSpend(item.category, -stillToCome, item.account_type);
      if (item.frequency !== "once" && stillToCome < 0) addTo(pending.recurringByCategory, item.category, -stillToCome);
    }
  }

  for (const aggregation of reconciliation.category_forecast_aggregations ?? []) {
    if (aggregation.forecastAmount >= 0) continue;
    const unspent = -aggregation.forecastAmount + aggregation.actualTotal;
    addSpend(aggregation.forecast.category, Math.max(0, unspent));
  }

  return pending;
}

function totalsByCategory(rows: CategorySpend[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) addTo(totals, row.category, row.amount);
  return totals;
}

const coveredKey = (month: string, category: string) => `${month}|${category}`;

/** month|category for each month a category budget applied, for its category and every one under it (#2674) */
export function budgetCoveredMonths(budgets: CategoryBudgetDates[], months: string[], coveredBy: Map<string, string[]>): Set<string> {
  const covered = new Set<string>();
  for (const budget of budgets) {
    for (const month of months.filter((m) => itemOccursInMonth(budget, m))) {
      for (const category of coveredBy.get(budget.category) ?? [budget.category]) covered.add(coveredKey(month, category));
    }
  }
  return covered;
}

/** Each category and bucket's spending over the months no category budget covered */
export function sumOutsideBudgets(rows: MonthCategorySpend[], covered: Set<string>): CategorySpend[] {
  const sums = new Map<string, CategorySpend>();
  for (const row of rows.filter((r) => !covered.has(coveredKey(r.month, r.category)))) {
    const key = `${row.category}|${row.ruleCategoryId}`;
    const sum = sums.get(key) ?? { category: row.category, ruleCategoryId: row.ruleCategoryId, amount: 0 };
    sum.amount = roundMoney(sum.amount + row.amount);
    sums.set(key, sum);
  }
  return [...sums.values()];
}

// Today counts as left: on the last day a month still has 1/days of its typical spending to come.
export function monthShareLeft(month: string, today: string): number {
  const { day, days, relation } = monthProgress(month, today);
  return (days - day + (relation === "current" ? 1 : 0)) / days;
}

/** Per category with no plan and effective bucket: its unplanned window spending averaged over the months of history, less what this month already spent, capped at the share of the month left (#2664, #2673) */
export function typicalStillToCome(
  months: number,
  window: CategorySpend[],
  planned: Set<string>,
  spentThisMonth: CategorySpend[],
  shareLeft: number,
): TypicalUnplannedLine[] {
  if (months < TYPICAL_UNPLANNED_MIN_MONTHS) return [];
  const lines = window
    .filter((row) => !planned.has(row.category) && !isUncategorized(row.category))
    .map((row) => ({ category: row.category, ruleCategoryId: row.ruleCategoryId, typical: roundMoney(row.amount / months) }))
    .filter((line) => line.typical > 0)
    .sort((a, b) => b.typical - a.typical || a.category.localeCompare(b.category));
  const typicalOf = totalsByCategory(lines.map((line) => ({ ...line, amount: line.typical })));
  const spent = totalsByCategory(spentThisMonth);
  // A charge can sit in another bucket this month than its history did, so the category's spending is spread over its lines.
  const unspentShare = (category: string) => Math.max(0, 1 - (spent.get(category) ?? 0) / typicalOf.get(category)!);
  return lines
    .map((line) => ({ ...line, stillToCome: roundMoney(line.typical * Math.min(unspentShare(line.category), shareLeft)) }))
    .filter((line) => line.stillToCome > 0);
}

// Kept out of spendByCategory: a line carries its own effective bucket, not the category's mapping.
export function addTypicalUnplanned(pending: PendingPlan, lines: TypicalUnplannedLine[]): PendingPlan {
  for (const line of lines) {
    if (line.ruleCategoryId === null) pending.unbucketedSpend += line.stillToCome;
    else addTo(pending.spendByRuleCategory, line.ruleCategoryId, line.stillToCome);
    pending.spend += line.stillToCome;
    pending.typicalSpend += line.stillToCome;
    pending.typical.push(line);
  }
  return pending;
}

type PlannedSource = { forecast_items?: Array<{ category: string; forecast_type?: string }> };

/** Categories with a plan item in the month, and every category a category budget there covers */
export async function plannedThisMonth(reconciliation: PlannedSource, covered: (category: string) => Promise<string[]>): Promise<Set<string>> {
  const items = reconciliation.forecast_items ?? [];
  const budgets = items.filter((item) => item.forecast_type === "category").map((item) => item.category);
  const descendants = (await Promise.all(budgets.map(covered))).flat();
  return new Set([...items.map((item) => item.category), ...descendants]);
}

type BreakdownBucket = MonthlyRuleBreakdown["rule_categories"][number];

// Savings' leftover income is only known at month end, so all of it is still to come; unbucketed plan lands in Wants as actuals do.
function pendingDollars(bucket: BreakdownBucket, breakdown: MonthlyRuleBreakdown, pending: PendingPlan): number {
  const planned = pending.spendByRuleCategory.get(bucket.rule_category_id) ?? 0;
  if (isSavingsBucket(bucket.rule_category_name)) return planned + breakdown.unassigned_amount;
  if (bucket.rule_category_name.toLowerCase() === "wants") return planned + pending.unbucketedSpend;
  return planned;
}

/** Per bucket, the points of a projected breakdown that are plan still to come, on the shares' own denominator (#1544) */
export function pendingShares(breakdown: MonthlyRuleBreakdown, pending: PendingPlan): Map<string, number> {
  const total = breakdown.rule_categories.reduce((sum, bucket) => sum + bucket.actual_amount, 0);
  return new Map(
    breakdown.rule_categories.map((bucket) => {
      const dollars = Math.min(bucket.actual_amount, Math.max(0, pendingDollars(bucket, breakdown, pending)));
      return [bucket.rule_category_name, total > 0 ? (dollars / total) * 100 : 0];
    }),
  );
}
