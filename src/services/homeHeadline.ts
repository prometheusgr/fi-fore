import type { CashStatusData, CashStatusTotals } from "../models/CashStatusBreakdown";
import { cashStatusTotals, moneyOutPastPlan } from "../utils/cashStatusMath";
import { roundMoney } from "../utils/moneyUtils";

// Under one month of planned Needs, next month's Needs can't be paid from cash alone.
export const CUSHION_SHORT_MONTHS = 1;

export type HomeVerdict = "on-plan" | "over-plan" | "below-zero" | "cushion-short" | "no-plan";

export interface HomeHeadline {
  kind: HomeVerdict;
  month: string;
  monthEnd: number;
  // Month end minus the plan's month end; null with no plan or no starting cash to plan from.
  planGap: number | null;
  // Money out past the month's whole plan; 0 unless over plan.
  overBy: number;
  cushionMonths: number | null;
}

function verdictOf(totals: CashStatusTotals, cushionMonths: number | null): HomeVerdict {
  if (totals.currentCash < 0 || totals.projectedCash < 0) return "below-zero";
  if (totals.originalRevenue === 0 && totals.originalExpense === 0) return "no-plan";
  if (moneyOutPastPlan(totals)) return "over-plan";
  if (cushionMonths !== null && cushionMonths < CUSHION_SHORT_MONTHS) return "cushion-short";
  return "on-plan";
}

/** How the month is going in one verdict, first the thing that is off: below zero, no plan, over plan, a short cushion; else on plan */
export function homeHeadline(data: CashStatusData, cushionMonths: number | null): HomeHeadline {
  const totals = cashStatusTotals(data);
  const kind = verdictOf(totals, cushionMonths);
  return {
    kind,
    month: data.currentMonth,
    monthEnd: roundMoney(totals.projectedCash),
    planGap: kind === "no-plan" || totals.plannedCash === null ? null : roundMoney(totals.projectedCash - totals.plannedCash),
    overBy: kind === "over-plan" ? roundMoney(totals.originalExpense - totals.actualExpense) : 0,
    cushionMonths,
  };
}
