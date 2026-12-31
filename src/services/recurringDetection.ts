import { AccountType, accountTypeOf } from "../models/Account";
import type { ForecastItem } from "../models/Forecast";
import type { RecurringFrequency, RecurringHistoryRow, RecurringProposal } from "../models/RecurringProposal";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { categoryNameKey } from "../utils/categoryNameKey";
import { addMonths } from "../utils/dateUtils";
import { suggestRulePattern } from "../utils/rulePattern";
import { dayNumber } from "./cardPaymentDates";
import { scoreMatch } from "./matchScore";
import { MIN_SUGGESTION_CONFIDENCE } from "./suggestedMatches";

// Three monthly or quarterly charges show a habit, as for card payments; one yearly repeat is all two years of history can show.
export const RECURRING_MIN_OCCURRENCES: Record<RecurringFrequency, number> = { monthly: 3, quarterly: 3, yearly: 2 };

// A weekend plus a bank holiday can move either date of a gap by a few days.
export const RECURRING_GAP_TOLERANCE_DAYS = 4;

// A bill that moves with usage or one price change stays within a fifth of its usual amount; everyday spending swings wider.
export const RECURRING_AMOUNT_TOLERANCE = 0.2;

// The last three charges follow a price change yet smooth one odd month.
export const RECURRING_RECENT_AMOUNTS = 3;

// Two yearly renewals and the days between them fit in 25 months.
export const RECURRING_HISTORY_MONTHS = 25;

const CYCLE_DAYS: Record<RecurringFrequency, [number, number]> = {
  monthly: [28, 31],
  quarterly: [89, 92],
  yearly: [365, 366],
};

const CYCLE_MONTHS: Record<RecurringFrequency, number> = { monthly: 1, quarterly: 3, yearly: 12 };

const FREQUENCIES: RecurringFrequency[] = ["monthly", "quarterly", "yearly"];

// Money moved between the household's own accounts, named as such by the bank or the category.
const TRANSFER_WORDS = /\b(card payment|credit card|payment thank you|transfers?|xfer)\b/i;

function gapWindow(frequency: RecurringFrequency): [number, number] {
  const [shortest, longest] = CYCLE_DAYS[frequency];
  return [shortest - RECURRING_GAP_TOLERANCE_DAYS, longest + RECURRING_GAP_TOLERANCE_DAYS];
}

function gapsOf(dates: string[]): number[] {
  const days = dates.map(dayNumber).sort((a, b) => a - b);
  return days.slice(1).map((day, i) => day - days[i]);
}

/** The cadence every gap between these dates fits, with enough occurrences to show it; null when none does. */
export function detectCadence(dates: string[]): RecurringFrequency | null {
  const gaps = gapsOf(dates);
  return (
    FREQUENCIES.find((frequency) => {
      const [low, high] = gapWindow(frequency);
      return dates.length >= RECURRING_MIN_OCCURRENCES[frequency] && gaps.every((gap) => gap >= low && gap <= high);
    }) ?? null
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Every amount sits within the tolerance of the usual (middle) amount. */
export function amountsStable(amounts: number[]): boolean {
  const usual = Math.abs(median(amounts));
  return usual > 0 && amounts.every((amount) => Math.abs(Math.abs(amount) - usual) <= RECURRING_AMOUNT_TOLERANCE * usual);
}

/** The middle of the latest charges, in cents. */
export function proposedAmount(amounts: number[]): number {
  return Math.round(median(amounts.slice(-RECURRING_RECENT_AMOUNTS)) * 100) / 100;
}

/** The first month from now the item falls in, kept on its cycle from the last occurrence. */
export function startMonthFor(lastDate: string, frequency: RecurringFrequency, currentMonth: string): string {
  let month = lastDate.slice(0, 7);
  while (month < currentMonth) month = addMonths(month, CYCLE_MONTHS[frequency]);
  return month;
}

/** Transfers and card payments are moves between the household's own accounts, never plan items. */
export function isExcludedRow(row: Pick<RecurringHistoryRow, "description" | "category" | "amount" | "accountType">): boolean {
  if (accountTypeOf(row.accountType) === AccountType.CREDIT && row.amount > 0) return true;
  return TRANSFER_WORDS.test(row.description ?? "") || TRANSFER_WORDS.test(row.category ?? "");
}

function merchantOf(description: string): string {
  return suggestRulePattern(description ?? "").trim();
}

/** One merchant, one account, one direction: what a dismissal remembers, so a price change never re-asks. */
export function proposalKey(row: Pick<RecurringHistoryRow, "description" | "amount" | "accountId">): string {
  return [row.accountId, row.amount < 0 ? "out" : "in", merchantOf(row.description).toLowerCase()].join("|");
}

function groupRows(rows: RecurringHistoryRow[]): Map<string, RecurringHistoryRow[]> {
  const groups = new Map<string, RecurringHistoryRow[]>();
  for (const row of rows) {
    if (row.amount === 0 || isExcludedRow(row) || !merchantOf(row.description)) continue;
    const key = proposalKey(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function newestDateByAccount(rows: RecurringHistoryRow[]): Map<number, string> {
  const newest = new Map<number, string>();
  for (const row of rows) {
    if ((newest.get(row.accountId) ?? "") < row.date) newest.set(row.accountId, row.date);
  }
  return newest;
}

// Still charging: the next occurrence is not overdue as of the account's newest imported row.
function stillActive(lastDate: string, frequency: RecurringFrequency, accountNewest: string): boolean {
  return dayNumber(lastDate) + gapWindow(frequency)[1] >= dayNumber(accountNewest);
}

function proposalFor(key: string, group: RecurringHistoryRow[], accountNewest: string, currentMonth: string): RecurringProposal | null {
  const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const frequency = detectCadence(sorted.map((r) => r.date));
  const amounts = sorted.map((r) => r.amount);
  const latest = sorted[sorted.length - 1];
  if (!frequency || !amountsStable(amounts) || isUncategorized(latest.category)) return null;
  if (!stillActive(latest.date, frequency, accountNewest)) return null;
  return {
    key,
    label: merchantOf(latest.description),
    category: latest.category,
    accountId: latest.accountId,
    accountName: latest.accountName,
    accountType: accountTypeOf(latest.accountType),
    frequency,
    amount: proposedAmount(amounts),
    startMonth: startMonthFor(latest.date, frequency, currentMonth),
    evidence: sorted.map((r) => ({ id: r.id, date: r.date, amount: r.amount })),
    matched: sorted.some((r) => r.matched),
  };
}

function byFrequencyThenSize(a: RecurringProposal, b: RecurringProposal): number {
  return FREQUENCIES.indexOf(a.frequency) - FREQUENCIES.indexOf(b.frequency) || Math.abs(b.amount) - Math.abs(a.amount) || a.label.localeCompare(b.label);
}

/** The charges and deposits in this history that repeat on a steady cycle at a steady amount (#507). */
export function detectRecurring(rows: RecurringHistoryRow[], currentMonth: string): RecurringProposal[] {
  const newest = newestDateByAccount(rows);
  const proposals: RecurringProposal[] = [];
  for (const [key, group] of groupRows(rows)) {
    const proposal = proposalFor(key, group, newest.get(group[0].accountId) ?? "", currentMonth);
    if (proposal) proposals.push(proposal);
  }
  return proposals.sort(byFrequencyThenSize);
}

type CategoryNode = { id: number; name: string; parent_id: number | null };

/** The categories a category budget counts: the budgeted ones and every category under them. */
export function budgetedCategoryKeys(categories: CategoryNode[], budgeted: string[]): Set<string> {
  const budgetKeys = new Set(budgeted.map(categoryNameKey));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const underBudget = (category: CategoryNode): boolean => {
    const seen = new Set<number>();
    for (let node: CategoryNode | undefined = category; node && !seen.has(node.id); node = byId.get(node.parent_id ?? -1)) {
      if (budgetKeys.has(categoryNameKey(node.name))) return true;
      seen.add(node.id);
    }
    return false;
  };
  return new Set([...budgetKeys, ...categories.filter(underBudget).map((c) => categoryNameKey(c.name))]);
}

type PlanLine = Pick<ForecastItem, "category" | "amount" | "notes" | "account_type" | "forecast_type">;

/** Already planned: an occurrence is matched, a category budget counts its category, or a plan item would match it. */
export function isCoveredByPlan(proposal: RecurringProposal, plan: PlanLine[], budgetedCategoryKeys: Set<string>): boolean {
  if (proposal.matched || budgetedCategoryKeys.has(categoryNameKey(proposal.category))) return true;
  const charge = { category: proposal.category, amount: proposal.amount, description: proposal.label, account_type: proposal.accountType };
  return plan
    .filter((item) => item.forecast_type !== "category")
    .some((item) => scoreMatch({ ...item, forecasted_amount: item.amount }, charge, []).confidence >= MIN_SUGGESTION_CONFIDENCE);
}
