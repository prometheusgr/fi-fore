import type { PlanBucketing } from "../models/BudgetRule";
import type { EffectiveBucket } from "../models/Category";
import type { ForecastItem } from "../models/Forecast";
import { isSplitFrom, planItemTitle } from "../models/Forecast";
import type { CategoryDrift } from "../models/MonthTrends";
import {
  planLineState,
  type PlanAnswer,
  type PlanDrift,
  type PlanGroup,
  type PlanGrouping,
  type PlanShow,
  type PlanItemsFilters,
  type PlanLine,
  type PlanLineState,
  type PlanLineStatus,
  type PlanShowCounts,
  type PlanSplit,
  FREQUENCY_OPTIONS,
} from "../models/PlanItems";
import { bucketRank } from "../models/Bucket";
import { accountTypeOf } from "../models/Account";
import { forecastAppliesToMonth, itemOccursInMonth } from "../utils/forecastApplicability";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { addAmount, emptyTotals } from "./whatIfEffects";
import { bucketGroupLabel, frequencyFilterValue, type ForecastMonthStatus } from "./forecastOverview";
import type { SuggestedMatchRow } from "./needsReviewGroups";

// An average month is the year that starts in the period month, as What-if reads the plan.
export const PLAN_YEAR_MONTHS = 12;

// Far enough to find a yearly bill's next month, or an every-N line's, after a skipped one.
const NEXT_OCCURRENCE_HORIZON = 36;

export interface OffPlanLine {
  drift: PlanDrift;
  newAmount: number;
}

export interface PlanStatusInputs {
  month: string;
  // Null when the month's reconciliation failed.
  statuses: Map<number, ForecastMonthStatus> | null;
  suggested: Map<number, SuggestedMatchRow>;
  offPlan: Map<number, OffPlanLine>;
  // A category line's charges in the month.
  budgetSpent: Map<number, number>;
  thisMonth: string;
}

/** The first month after `after` the line lands in, within three years; null once it has ended */
export function nextOccurrence(item: ForecastItem, after: string): string | null {
  for (let offset = 1; offset <= NEXT_OCCURRENCE_HORIZON; offset++) {
    const month = addMonths(after, offset);
    if (itemOccursInMonth(item, month)) return month;
  }
  return null;
}

// The months a what-if runs: a what-if line counts only inside them (PlanItemsPageService passes it).
export interface PlanWindow {
  start: string;
  end: string | null;
}

function occursInPlanMonth(item: ForecastItem, month: string, window?: PlanWindow): boolean {
  return window ? forecastAppliesToMonth(item, month, window.start, window.end) : itemOccursInMonth(item, month);
}

/** Signed, an average month over the year from `from`: a yearly bill spread over 12, a one-time line not at all */
export function averageMonthly(item: ForecastItem, from: string, window?: PlanWindow): number {
  if (item.frequency === "once") return 0;
  let total = 0;
  for (let offset = 0; offset < PLAN_YEAR_MONTHS; offset++) {
    if (occursInPlanMonth(item, addMonths(from, offset), window)) total += item.amount;
  }
  return roundMoney(total / PLAN_YEAR_MONTHS);
}

const skipsMonths = (item: ForecastItem) => item.frequency === "quarterly" || (item.frequency === "monthly" && (item.interval_months ?? 1) > 1);

/** The next 12 months from `from` a line that skips months lands in; undefined for every month, once or yearly */
export function monthsLanding(item: ForecastItem, from: string, window?: PlanWindow): string[] | undefined {
  if (!skipsMonths(item)) return undefined;
  const months = Array.from({ length: PLAN_YEAR_MONTHS }, (_, offset) => addMonths(from, offset));
  return months.filter((month) => occursInPlanMonth(item, month, window));
}

function reconciledStatus(item: ForecastItem, status: ForecastMonthStatus, inputs: PlanStatusInputs): PlanLineStatus {
  switch (status.kind) {
    case "matched":
      return { kind: "matched", date: status.date };
    case "category":
      return { kind: "budget", spent: inputs.budgetSpent.get(item.id) ?? 0, soFar: inputs.month === inputs.thisMonth };
    case "open":
      return status.delayedFrom ? { kind: "not-seen", delayedFrom: status.delayedFrom } : { kind: "not-seen" };
    case "reviewed":
      return { kind: "reviewed" };
    case "delayed":
      return { kind: "delayed", to: status.to };
    case "cancelled":
      return { kind: "skipped" };
    case "upcoming":
      return { kind: "upcoming" };
    case "not-due":
      return { kind: "not-due", next: nextOccurrence(item, inputs.month) };
  }
}

/** Off plan (this month only: drift runs up to today) before a waiting match, a waiting match before the month's reconciliation */
export function planLineStatus(item: ForecastItem, inputs: PlanStatusInputs, scenarioName?: string): PlanLineStatus {
  if (item.scenario_id) return { kind: "what-if", scenarioId: item.scenario_id, scenarioName: scenarioName ?? "What-if" };
  if (inputs.statuses?.get(item.id)?.kind === "cancelled") return { kind: "skipped" };
  const off = inputs.month === inputs.thisMonth ? inputs.offPlan.get(item.id) : undefined;
  if (off && itemOccursInMonth(item, inputs.month)) return { kind: "off-plan", drift: off.drift, newAmount: off.newAmount };
  const suggested = inputs.suggested.get(item.id);
  if (suggested) {
    const { transaction, forecast } = suggested;
    return {
      kind: "suggested",
      transactionId: transaction.transaction_id,
      description: transaction.description,
      amount: transaction.amount,
      ...(forecast.delayed_from ? { delayedFrom: forecast.delayed_from } : {}),
    };
  }
  if (!inputs.statuses) return { kind: "unavailable" };
  return reconciledStatus(item, inputs.statuses.get(item.id) ?? { kind: "not-due" }, inputs);
}

// The one line Update plan moves: the category's largest monthly spending item still running this month (MonthTrendsService).
export function categoryPlanLine(items: ForecastItem[], category: string, thisMonth: string): ForecastItem | undefined {
  return items
    .filter((item) => !item.scenario_id && item.category === category && item.frequency === "monthly" && !item.interval_months && item.amount < 0)
    .filter((item) => (!item.target_month || item.target_month <= thisMonth) && (!item.end_month || item.end_month >= thisMonth))
    .sort((a, b) => a.amount - b.amount)[0];
}

/** Month trends' drift, on the plan line Update plan would move: the same reading Month shows (#2430) */
export function offPlanByItem(items: ForecastItem[], drift: CategoryDrift[], thisMonth: string): Map<number, OffPlanLine> {
  const lines = new Map<number, OffPlanLine>();
  for (const d of drift) {
    if (d.kind === "unplanned") continue;
    const line = categoryPlanLine(items, d.category, thisMonth);
    if (!line) continue;
    lines.set(line.id, {
      drift: { direction: d.kind, gap: Math.abs(d.gap), average: d.average, monthsRunning: d.monthsRunning },
      newAmount: roundMoney(line.amount - d.gap),
    });
  }
  return lines;
}

/** Days' Match suggested rows, by plan line; the month's own occurrence beats one delayed in */
export function suggestedByItem(rows: SuggestedMatchRow[]): Map<number, SuggestedMatchRow> {
  const ownLast = [...rows].sort((a, b) => Number(!a.forecast.delayed_from) - Number(!b.forecast.delayed_from));
  return new Map(ownLast.map((row) => [row.forecast.forecast_id, row]));
}

function searchText(item: ForecastItem): string {
  return [planItemTitle(item), item.notes ?? "", item.category].join(" ").toLowerCase();
}

export function filterPlanItems(items: ForecastItem[], filters: PlanItemsFilters): ForecastItem[] {
  const q = filters.q?.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!q || searchText(item).includes(q)) &&
      (!filters.accountType || accountTypeOf(item.account_type) === filters.accountType) &&
      (!filters.frequency || frequencyFilterValue(item) === filters.frequency) &&
      (!filters.category || item.category === filters.category),
  );
}

/** Lines Change from split off sit behind the line they came from (#2546): the page lists the line once, with its earlier amounts */
export function foldSplitHistory(items: ForecastItem[]): { shown: ForecastItem[]; earlier: Map<number, NonNullable<PlanLine["earlier"]>> } {
  const earlier = new Map<number, NonNullable<PlanLine["earlier"]>>();
  const folded = new Set<number>();
  for (const item of items) {
    const histories = items.filter((other) => isSplitFrom(other, item)).sort((a, b) => a.end_month!.localeCompare(b.end_month!));
    if (histories.length === 0) continue;
    earlier.set(item.id, histories.map((h) => ({ amount: h.amount, until: h.end_month! })));
    histories.forEach((h) => folded.add(h.id));
  }
  return { shown: items.filter((item) => !folded.has(item.id)), earlier };
}

export function filterHistory<T extends { label: string; category: string; accountType: string; frequency: string }>(
  proposals: T[],
  filters: PlanItemsFilters,
): T[] {
  const q = filters.q?.trim().toLowerCase();
  return proposals.filter(
    (p) =>
      (!q || `${p.label} ${p.category}`.toLowerCase().includes(q)) &&
      (!filters.accountType || accountTypeOf(p.accountType) === filters.accountType) &&
      (!filters.frequency || p.frequency === filters.frequency) &&
      (!filters.category || p.category === filters.category),
  );
}

export function planShowCounts(lines: PlanLine[], historyCount: number): PlanShowCounts {
  const counts: PlanShowCounts = { "off-plan": 0, suggested: 0, "not-seen": 0, matched: 0, "not-due": 0, history: historyCount };
  for (const line of lines) {
    const state = planLineState(line.status);
    if (state !== "what-if") counts[state] += 1;
  }
  return counts;
}

/** Where the bucket grouping files a line: Income, its bucket, or the fallback (as the ratio does) */
export function lineBucket(item: ForecastItem, buckets: Map<string, EffectiveBucket>): string {
  return bucketGroupLabel(item, buckets.get(item.category));
}

// Decisions first; what needs nothing folds below.
const STATE_ORDER: { key: string; states: PlanLineState[] }[] = [
  { key: "decide", states: ["off-plan", "suggested"] },
  { key: "matched", states: ["matched"] },
  { key: "not-seen", states: ["not-seen"] },
  { key: "not-due", states: ["not-due"] },
  { key: "what-if", states: ["what-if"] },
];

function group(key: string, lines: PlanLine[]): PlanGroup {
  return { key, lines, monthly: roundMoney(lines.reduce((sum, line) => sum + line.monthly, 0)) };
}

function byState(lines: PlanLine[]): PlanGroup[] {
  return STATE_ORDER.map(({ key, states }) => group(key, lines.filter((line) => states.includes(planLineState(line.status))))).filter(
    (g) => g.lines.length > 0,
  );
}

function bucketOrder(a: string, b: string): number {
  if (a === "Income" || b === "Income") return Number(b === "Income") - Number(a === "Income");
  return bucketRank(a) - bucketRank(b) || a.localeCompare(b);
}

function byKey(lines: PlanLine[], keyOf: (line: PlanLine) => string, order: (a: string, b: string) => number): PlanGroup[] {
  const keys = [...new Set(lines.map(keyOf))].sort(order);
  return keys.map((key) => group(key, lines.filter((line) => keyOf(line) === key)));
}

const frequencyRank = (key: string) => FREQUENCY_OPTIONS.findIndex(([value]) => value === key);

export function groupPlanLines(lines: PlanLine[], grouping: PlanGrouping): PlanGroup[] {
  if (grouping === "bucket") return byKey(lines, (line) => line.bucket ?? "", bucketOrder);
  if (grouping === "frequency") return byKey(lines, (line) => frequencyFilterValue(line.item), (a, b) => frequencyRank(a) - frequencyRank(b));
  return byState(lines);
}

/** The groups the Show chip keeps: one state's lines, none for From your history, every line for All */
export function shownGroups(lines: PlanLine[], grouping: PlanGrouping, show?: PlanShow): PlanGroup[] {
  if (show === "history") return [];
  const kept = show ? lines.filter((line) => planLineState(line.status) === show) : lines;
  return groupPlanLines(kept, grouping);
}

/** The plan in an average month: money in, each bucket's lines, and what no line spends */
export function planSplit(items: ForecastItem[], from: string, bucketing: PlanBucketing | null): PlanSplit | null {
  if (!bucketing) return null;
  const totals = items.reduce((sum, item) => addAmount(sum, item, averageMonthly(item, from), bucketing), emptyTotals());
  const moneyIn = roundMoney(totals.income);
  const share = (amount: number) => (moneyIn > 0 ? (amount / moneyIn) * 100 : null);
  const buckets = bucketing.lines.map((line) => {
    const amount = roundMoney(totals.spend.get(line.bucket) ?? 0);
    return { bucket: line.bucket, amount, share: share(amount), line: line.line, colorCode: line.colorCode };
  });
  const spent = [...totals.spend.values()].reduce((sum, amount) => sum + amount, 0);
  const noPlanLine = roundMoney(moneyIn - spent);
  return { moneyIn, buckets, noPlanLine, noPlanShare: share(noPlanLine) };
}

function isRunning(item: ForecastItem, month: string): boolean {
  return !item.end_month || item.end_month >= month;
}

/** The answer card for the period month, over the plan itself (never a what-if's lines) */
export function planAnswer(items: ForecastItem[], lines: PlanLine[], month: string, bucketing: PlanBucketing | null): PlanAnswer {
  const plan = items.filter((item) => !item.scenario_id);
  const skipped = new Set(lines.filter((line) => line.status.kind === "skipped").map((line) => line.item.id));
  const inMonth = plan.filter((item) => itemOccursInMonth(item, month) && !skipped.has(item.id));
  const states = lines.map((line) => line.status.kind);
  const moneyIn = roundMoney(inMonth.filter((item) => item.amount > 0).reduce((sum, item) => sum + item.amount, 0));
  const plannedOut = roundMoney(-inMonth.filter((item) => item.amount < 0).reduce((sum, item) => sum + item.amount, 0));
  return {
    offPlan: states.filter((kind) => kind === "off-plan").length,
    suggested: states.filter((kind) => kind === "suggested").length,
    moneyIn,
    plannedOut,
    leftOver: roundMoney(moneyIn - plannedOut),
    yearlyBills: roundMoney(
      -plan.filter((item) => item.frequency === "yearly" && item.amount < 0 && isRunning(item, month)).reduce((sum, item) => sum + item.amount, 0),
    ),
    split: planSplit(plan, month, bucketing),
  };
}
