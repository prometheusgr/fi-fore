import { cellMark, type BucketLine, type CategoryTrend, type MoneyFlows, type TrendMonth, type YearFigures } from "../models/MonthTrends";
import type { MissedCharge, MonthHeadline, RatioRow, ReviewLine, YearEffect } from "../models/MonthReview";
import type { ForecastItemWithMatch, MonthlyReconciliation } from "../models/Reconciliation";
import { planItemLabel } from "../models/Forecast";
import { planItemDueDate } from "../utils/overduePlanItems";
import { roundMoney } from "../utils/moneyUtils";

export function monthHeadline(actual: MoneyFlows | null, plan: MoneyFlows): MonthHeadline {
  const facts = { spent: actual?.spent ?? 0, planSpent: plan.spent, savingsRate: actual?.savingsRate ?? null };
  if (!actual) return { kind: "no-figures", ...facts };
  if (plan.spent <= 0) return { kind: "no-plan", ...facts };
  return { kind: Math.round(actual.spent) <= Math.round(plan.spent) ? "held" : "over", ...facts };
}

function lineOf(row: CategoryTrend, month: string): ReviewLine | null {
  const figures = row.months.find((candidate) => candidate.month === month);
  if (!figures || figures.actual === null) return null;
  return {
    category: row.category,
    bucket: row.bucket,
    actual: figures.actual,
    plan: figures.plan,
    gap: roundMoney(Math.abs(figures.actual - figures.plan)),
    unplanned: figures.plan === 0,
  };
}

/** Categories over or under the month's plan by CELL_MARK_MIN or more, as Trends marks them; largest gap first */
export function reviewLines(categories: CategoryTrend[], month: string): { over: ReviewLine[]; under: ReviewLine[] } {
  const lines = categories.map((row) => lineOf(row, month)).filter((line): line is ReviewLine => line !== null);
  const byGap = (a: ReviewLine, b: ReviewLine) => b.gap - a.gap || a.category.localeCompare(b.category);
  return {
    over: lines.filter((line) => cellMark(line.actual, line.plan) === "over").sort(byGap),
    under: lines.filter((line) => cellMark(line.actual, line.plan) === "under").sort(byGap),
  };
}

// A charge or deposit the plan expected in this month and never matched; a budget line has no one charge to miss.
function isMissed(item: ForecastItemWithMatch): boolean {
  return !item.is_matched && !item.cancelled && !item.delayed_to && item.forecast_type !== "category";
}

/** Plan items an ended month never saw, whether or not the household marked them reviewed; largest first */
export function missedCharges(
  reconciliation: Pick<MonthlyReconciliation, "month" | "unmatched_forecasts" | "reviewed_forecasts">,
  lastPaid: Map<number, string>,
): MissedCharge[] {
  return [...reconciliation.unmatched_forecasts, ...reconciliation.reviewed_forecasts]
    .filter(isMissed)
    .map((item) => ({
      name: planItemLabel(item),
      category: item.category,
      due: item.delayed_from ? null : planItemDueDate(reconciliation.month, lastPaid.get(item.forecast_id)),
      month: item.occurrence_month ?? reconciliation.month,
      amount: roundMoney(Math.abs(item.forecasted_amount)),
      income: item.forecasted_amount > 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

export function ratioRows(month: Pick<TrendMonth, "split">, lines: BucketLine[]): RatioRow[] {
  const shareOf = (shares: TrendMonth["split"]["plan"] | null, bucket: string) => shares?.find((share) => share.bucket === bucket)?.share ?? null;
  return lines.map((line) => ({
    bucket: line.bucket,
    colorCode: line.colorCode,
    actual: shareOf(month.split.actual, line.bucket),
    plan: shareOf(month.split.plan, line.bucket),
    target: line.line,
  }));
}

export function yearEffect(actual: MoneyFlows | null, plan: MoneyFlows, year: Pick<YearFigures, "year" | "total" | "plan">): YearEffect | null {
  if (!actual) return null;
  return {
    year: year.year,
    change: roundMoney(actual.saved - plan.saved),
    yearSaved: roundMoney(year.total.saved),
    yearPlanSaved: roundMoney(year.plan.saved),
  };
}
