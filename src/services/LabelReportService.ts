import type { LabelRepository } from "../repositories/LabelRepository";
import type { ForecastService } from "./ForecastService";
import type { CategoryService } from "./CategoryService";
import { planItemLabel } from "../models/Forecast";
import type { Transaction } from "../models/Transaction";
import {
  MAX_LABEL_REPORT_YEARS,
  type LabelReport,
  type LabelReportComparison,
  type LabelReportPlanItem,
  type LabelReportPlanLine,
  type LabelReportRange,
  type LabelReportRow,
  type LabelReportTotals,
} from "../models/LabelReport";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { isCalendarDate, monthsBetween } from "../utils/dateUtils";
import { frequencyLabel, planItemRange, planOccurrencesInMonth, type PlanChanges } from "../utils/forecastApplicability";
import { roundMoney } from "../utils/moneyUtils";
import { buildIncomeCategorySet, countsAsIncome } from "../utils/CategoryClassificationUtils";

export type LabelReportDeps = {
  labelRepository: Pick<LabelRepository, "findByName" | "reportTransactions" | "planItemsWithLabel">;
  forecastService: Pick<ForecastService, "getPlanChanges">;
  categoryService: Pick<CategoryService, "getCategoryTree">;
};

// Plain arithmetic: Date maps the years 0-99 to 1900-1999.
function monthAt(first: string, offset: number): string {
  const [year, month] = first.split("-").map(Number);
  const index = year * 12 + month - 1 + offset;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Every month the range touches: a plan item counts in each, whatever day the range starts or ends on */
export function monthsInRange(range: LabelReportRange): string[] {
  const first = range.from.slice(0, 7);
  return Array.from({ length: monthsBetween(first, range.to.slice(0, 7)) + 1 }, (_, i) => monthAt(first, i));
}

export function checkLabelReportRange(range: LabelReportRange): LabelReportRange {
  if (!isCalendarDate(range.from) || !isCalendarDate(range.to)) throw new ValidationError("Choose a start and an end date.");
  if (range.from > range.to) throw new ValidationError("The range ends before it starts.");
  if (monthsBetween(range.from.slice(0, 7), range.to.slice(0, 7)) >= MAX_LABEL_REPORT_YEARS * 12) {
    throw new ValidationError(`Choose a range of at most ${MAX_LABEL_REPORT_YEARS} years.`);
  }
  return range;
}

/** What the plan holds for the item in each month, as the forecast views count it: delays and cancellations included */
export function planLineInRange(
  item: LabelReportPlanItem,
  months: string[],
  changes: PlanChanges = {},
  incomeCategories: Set<string> = new Set(),
): LabelReportPlanLine {
  const { startMonth, endMonth } = planItemRange(item);
  const occurrences = months.reduce((sum, month) => sum + planOccurrencesInMonth(item, month, startMonth, endMonth, changes), 0);
  return {
    id: item.id,
    name: planItemLabel(item),
    category: item.category,
    amount: item.amount,
    frequency: frequencyLabel(item),
    occurrences,
    total: roundMoney(item.amount * occurrences),
    income: countsAsIncome(item.category, item.amount, incomeCategories),
  };
}

const sum = (amounts: number[]): number => roundMoney(amounts.reduce((total, amount) => total + amount, 0)) || 0;
const outflow = (amounts: number[]): number => sum(amounts.map((amount) => -amount));

export function labelReportTotals(
  transactions: Transaction[],
  planLines: LabelReportPlanLine[],
  incomeCategories: Set<string> = new Set(),
): LabelReportTotals {
  const isIncome = (t: Transaction) => countsAsIncome(t.category, t.amount, incomeCategories);
  const spent = outflow(transactions.filter((t) => !isIncome(t)).map((t) => t.amount));
  const moneyIn = sum(transactions.filter(isIncome).map((t) => t.amount));
  const spendLines = planLines.filter((line) => !line.income);
  const incomeLines = planLines.filter((line) => line.income);
  const planned = spendLines.length > 0 ? outflow(spendLines.map((line) => line.total)) : null;
  const plannedIn = incomeLines.length > 0 ? sum(incomeLines.map((line) => line.total)) : null;
  return { spent, planned, remaining: planned === null ? null : roundMoney(planned - spent), moneyIn, plannedIn };
}

/** One label's report from its rows: transfers left out, only plan items that fall in the range */
export function buildLabelReport(
  label: string,
  range: LabelReportRange,
  rows: LabelReportRow[],
  planItems: LabelReportPlanItem[],
  changes: PlanChanges = {},
  incomeCategories: Set<string> = new Set(),
): LabelReport {
  const transactions = rows.filter((t) => !t.left_out_transfer);
  const months = monthsInRange(range);
  const planLines = planItems
    .map((item) => planLineInRange(item, months, changes, incomeCategories))
    .filter((line) => line.occurrences > 0);
  return {
    label,
    range,
    transactions,
    planLines,
    totals: labelReportTotals(transactions, planLines, incomeCategories),
    transfersLeftOut: rows.length - transactions.length,
  };
}

const monthOf = (row: Transaction): string => row.date.slice(0, 7);

function readingOf(rows: Transaction[], lines: LabelReportPlanLine[], incomeCategories: Set<string>) {
  const { spent, planned, remaining } = labelReportTotals(rows, lines, incomeCategories);
  return { spent, planned, remaining };
}

/** The range's spending and plan as it was, and with the label's rows and plan items out: the same counting as the label's own totals */
export function buildLabelComparison(
  range: LabelReportRange,
  labelled: Transaction[],
  labelledItems: LabelReportPlanItem[],
  everyRow: LabelReportRow[],
  everyPlanItem: LabelReportPlanItem[],
  changes: PlanChanges = {},
  incomeCategories: Set<string> = new Set(),
): LabelReportComparison {
  const all = buildLabelReport("", range, everyRow, everyPlanItem, changes, incomeCategories);
  const labelledIds = new Set(labelled.map((t) => t.id));
  const labelledItemIds = new Set(labelledItems.map((item) => item.id));
  const withoutRows = all.transactions.filter((t) => !labelledIds.has(t.id));
  const withoutLines = all.planLines.filter((line) => !labelledItemIds.has(line.id));
  const spentIn = (rows: Transaction[], month: string) => labelReportTotals(rows.filter((t) => monthOf(t) === month), [], incomeCategories).spent;
  return {
    with: readingOf(all.transactions, all.planLines, incomeCategories),
    without: readingOf(withoutRows, withoutLines, incomeCategories),
    months: monthsInRange(range).map((month) => ({
      month,
      labelSpent: spentIn(labelled, month),
      withSpent: spentIn(all.transactions, month),
      withoutSpent: spentIn(withoutRows, month),
    })),
  };
}

// One label over a date range: what it spent, what the plan expected, and what is left (#1143).
export class LabelReportService {
  constructor(private readonly deps: LabelReportDeps) {}

  async report(labelName: string, range: LabelReportRange): Promise<LabelReport> {
    const label = await this.deps.labelRepository.findByName(labelName);
    if (!label) throw new NotFoundError("Label", labelName);
    const { from, to } = checkLabelReportRange(range);
    const [rows, planItems, everyRow, everyPlanItem, changes, tree] = await Promise.all([
      this.deps.labelRepository.reportTransactions(label.id, from, to),
      this.deps.labelRepository.planItemsWithLabel(label.id),
      this.deps.labelRepository.reportTransactions(null, from, to),
      this.deps.labelRepository.planItemsWithLabel(null),
      this.deps.forecastService.getPlanChanges(),
      this.deps.categoryService.getCategoryTree(),
    ]);
    const income = buildIncomeCategorySet(tree);
    const report = buildLabelReport(label.name, { from, to }, rows, planItems, changes, income);
    const comparison = buildLabelComparison({ from, to }, report.transactions, planItems, everyRow, everyPlanItem, changes, income);
    return { ...report, comparison };
  }
}
