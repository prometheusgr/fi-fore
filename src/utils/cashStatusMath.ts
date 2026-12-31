import { CASH_STATUS_CELLS } from "../models/CashStatusBreakdown";
import type {
  BreakdownLine,
  CashChurnTotals,
  CashChurnTransaction,
  CashStatusCell,
  CashStatusData,
  CashStatusTotals,
  ProjectionBasis,
} from "../models/CashStatusBreakdown";

export function summarizeCashChurn(rows: CashChurnTransaction[]): CashChurnTotals {
  const inflows = rows.filter((row) => row.amount > 0);
  const outflows = rows.filter((row) => row.amount < 0);
  return {
    totalInflows: inflows.reduce((sum, row) => sum + row.amount, 0),
    totalOutflows: outflows.reduce((sum, row) => sum + row.amount, 0),
    inflowCount: inflows.length,
    outflowCount: outflows.length,
  };
}

export function breakdownLineAmount(line: BreakdownLine): number {
  if (line.kind === "transaction") return line.transaction.amount;
  if (line.kind === "plan") return line.plan.amount;
  return line.amount;
}

// Oldest month has no prior-month balance entry (#1405); back into it so the math adds up.
function resolveStartingCash(data: CashStatusData, currentCash: number, actualNet: number) {
  if (data.projectedStart) return { startingCash: data.projectedStart.startingCash, startingSource: "projected" as const };
  if (data.priorMonthCashBalance !== null) {
    return { startingCash: data.priorMonthCashBalance, startingSource: "recorded" as const };
  }
  if (currentCash === 0 && actualNet === 0) return { startingCash: null, startingSource: "none" as const };
  return { startingCash: currentCash - actualNet, startingSource: "worked-back" as const };
}

// Money out past the month's starting cash while cash is still above zero: payment timing still matters (#2402, #2409).
function moneyOutPastStartingCash(basis: ProjectionBasis, startingCash: number | null, currentCash: number, churn: CashStatusData["cashChurnData"]): boolean {
  if (basis === "closed" || startingCash === null || currentCash < 0) return false;
  return Math.abs(churn.totalOutflows) > startingCash;
}

/** Every Cash figure, worked out once for the tiles and their breakdowns (#1287) */
export function cashStatusTotals(data: CashStatusData): CashStatusTotals {
  const { cashChurnData: churn, cashForecastData: forecast } = data;
  // A future month's balance column already holds the months before it; its Cash tile reads "Cash today", so it shows today's (#1287).
  const currentCash = data.projectedStart ? data.projectedStart.todayCash : data.accountBalances.cash.actual;
  const actualNet = churn.totalInflows + churn.totalOutflows;
  const projection = {
    basis: forecast.projectionBasis ?? "remaining",
    incomeTotal: forecast.projectionIncomeTotal ?? forecast.incomeTotal,
    expenseTotal: forecast.projectionExpenseTotal ?? forecast.expenseTotal,
  };
  const start = data.projectedStart ?? null;
  let baseline: CashStatusTotals["baseline"] = null;
  if (start) baseline = { amount: start.startingCash, label: "projected starting cash" };
  else if (projection.basis === "remaining") baseline = { amount: currentCash, label: "current cash" };
  const projectedCash = baseline
    ? baseline.amount + projection.incomeTotal + projection.expenseTotal
    : data.accountBalances.cash.forecast;

  const starting = resolveStartingCash(data, currentCash, actualNet);
  const originalNet = forecast.incomeTotal + forecast.expenseTotal;

  return {
    ...starting,
    actualRevenue: churn.totalInflows,
    actualExpense: churn.totalOutflows,
    actualNet,
    currentCash,
    originalRevenue: forecast.incomeTotal,
    originalExpense: forecast.expenseTotal,
    originalNet,
    projection,
    baseline,
    projectedCash,
    churnWarning: moneyOutPastStartingCash(projection.basis, starting.startingCash, currentCash, churn),
    plannedCash: starting.startingCash === null ? null : starting.startingCash + originalNet,
  };
}

/** Money out so far is past the month's whole planned money out */
export function moneyOutPastPlan(totals: Pick<CashStatusTotals, "originalExpense" | "actualExpense">): boolean {
  return totals.originalExpense < 0 && totals.actualExpense < totals.originalExpense;
}

const REMAINING_CELLS: readonly CashStatusCell[] = ["remaining-revenue", "remaining-expense", "remaining-net", "projected-eom"];

/** The cells the month's Cash tiles open; the breakdown answers only these (#2261) */
export function shownCashStatusCells(data: CashStatusData): ReadonlySet<CashStatusCell> {
  const totals = cashStatusTotals(data);
  const hidden = new Set<CashStatusCell>();
  if (totals.projection.basis === "closed") REMAINING_CELLS.forEach((cell) => hidden.add(cell));
  if (totals.startingCash === null) hidden.add("starting-cash");
  // An open month ending below zero says "Below zero" in place of the plan's button.
  if (totals.plannedCash === null || (totals.projection.basis !== "closed" && totals.projectedCash < 0)) hidden.add("planned-eom");
  return new Set(CASH_STATUS_CELLS.filter((cell) => !hidden.has(cell)));
}
