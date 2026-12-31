import type { Transaction } from "./Transaction";
import type { ForecastItem } from "./Forecast";
import { formatMoney } from "../utils/formatMoney";

// The issue's "one page per ~40 transactions": 40 rows at 9pt fit a Letter page under the receipt's header (#1143).
export const RECEIPT_ROWS_PER_PAGE = 40;

// Longer than a mortgage or a rental's life, and still a quick count of each plan item's months.
export const MAX_LABEL_REPORT_YEARS = 30;

// A busy label over years runs to thousands of rows: the page lists the latest ones, the exports and Transactions all.
export const LABEL_REPORT_PAGE_ROWS = 200;

/** A plan item carrying the label; a what-if's line also carries the months its what-if is in the plan */
export type LabelReportPlanItem = ForecastItem & {
  scenario_start_month?: string | null;
  scenario_end_month?: string | null;
};

/** Both ends inclusive, YYYY-MM-DD */
// Set on every transfer leg but a cash payment to a loan: a loan has no charges, so its payment is the spending.
export type LabelReportRow = Transaction & { left_out_transfer?: number };

export interface LabelReportRange {
  from: string;
  to: string;
}

/** One plan item carrying the label, and what it plans inside the range */
export interface LabelReportPlanLine {
  id: number;
  name: string;
  category: string;
  amount: number;
  frequency: string;
  occurrences: number;
  total: number;
  /** Money in, by the app's one income rule; it counts toward plannedIn, not planned */
  income: boolean;
}

/** Spent and planned read as money going out, so a refund lowers spent; income stays apart, as rent on a rental's label */
export interface LabelReportTotals {
  spent: number;
  planned: number | null;
  /** null with no spending plan to compare against */
  remaining: number | null;
  moneyIn: number;
  plannedIn: number | null;
}

/** The whole range's spending against the whole plan: spent, planned, and what is left */
export interface LabelReportReading {
  spent: number;
  planned: number | null;
  remaining: number | null;
}

export interface LabelReportMonth {
  month: string;
  labelSpent: number;
  withSpent: number;
  withoutSpent: number;
}

/** The household's spending and plan over the range, as it happened and with the label's rows and plan items taken out */
export interface LabelReportComparison {
  with: LabelReportReading;
  without: LabelReportReading;
  months: LabelReportMonth[];
}

export interface LabelReport {
  label: string;
  range: LabelReportRange;
  transactions: Transaction[];
  planLines: LabelReportPlanLine[];
  totals: LabelReportTotals;
  /** Labelled moves between the household's own accounts, which spend nothing */
  transfersLeftOut: number;
  comparison?: LabelReportComparison;
}

export function defaultLabelReportRange(year: string): LabelReportRange {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/** How the page and the receipt name what is left: a negative remaining reads as the amount over plan */
export function remainingFigure(remaining: number): { name: string; amount: number } {
  return remaining < 0 ? { name: "Over plan", amount: -remaining } : { name: "Remaining", amount: remaining };
}

const isCalendarYear = ({ from, to }: LabelReportRange): boolean => from.slice(5) === "01-01" && to.slice(5) === "12-31" && from.slice(0, 4) === to.slice(0, 4);

/** The one-line answer: what the label cost, and where the range stands against plan without it */
export function comparisonSentence(report: LabelReport): string | null {
  const { comparison } = report;
  if (!comparison) return null;
  const period = isCalendarYear(report.range) ? "the year" : "this range";
  const cost = `${report.label} cost ${formatMoney(report.totals.spent)}`;
  const { remaining, spent } = comparison.without;
  if (remaining === null) return `${cost}; without it ${period} spends ${formatMoney(spent)}.`;
  const { amount } = remainingFigure(remaining);
  return `${cost}; without it ${period} is ${formatMoney(amount)} ${remaining < 0 ? "over" : "under"} plan.`;
}
