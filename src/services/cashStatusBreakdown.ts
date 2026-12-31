import type {
  BreakdownGroup,
  BreakdownLine,
  CashChurnTransaction,
  CashPlanRow,
  CashStatusBreakdown,
  CashStatusCell,
  CashStatusData,
  CashStatusRows,
  CashStatusTotals,
} from "../models/CashStatusBreakdown";
import { cashStatusCellTitle } from "../models/CashStatusBreakdown";
import { addMonths, formatMonthDisplay } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { NotFoundError } from "../errors/AppError";
import { breakdownLineAmount, cashStatusTotals, shownCashStatusCells } from "../utils/cashStatusMath";

type BreakdownSource = CashStatusData & { rows: CashStatusRows };

const ACTUAL_BASIS =
  "Cash accounts only. A move between two of your cash accounts is left out; a move to or from a card or investment account counts.";

const titleFor = (cell: CashStatusCell, totals: CashStatusTotals): string => cashStatusCellTitle(cell, totals.projection.basis);
const part = (label: string, amount: number, planned = false): BreakdownLine => ({ kind: "part", label, amount, planned });
const transactions = (rows: CashChurnTransaction[]): BreakdownLine[] =>
  rows.map((transaction) => ({ kind: "transaction", transaction }));
const plans = (rows: CashPlanRow[]): BreakdownLine[] => rows.map((plan) => ({ kind: "plan", plan }));

function moneyIn(source: BreakdownSource): BreakdownGroup {
  return { heading: "Money in", lines: transactions(source.rows.churn.filter((t) => t.amount > 0)), empty: "No money came into cash this month." };
}

function moneyOut(source: BreakdownSource): BreakdownGroup {
  return { heading: "Money out", lines: transactions(source.rows.churn.filter((t) => t.amount < 0)), empty: "No money left cash this month." };
}

function planIn(rows: CashPlanRow[]): BreakdownGroup {
  return { heading: "Planned in", lines: plans(rows), empty: "Nothing planned in." };
}

function planOut(rows: CashPlanRow[]): BreakdownGroup {
  return { heading: "Planned out", lines: plans(rows), empty: "Nothing planned out." };
}

function inferredNote(rows: CashPlanRow[]): string {
  return rows.some((row) => row.kind === "card-payment") ? " A card payment marked (inferred) is fi-fore's guess from past payments." : "";
}

// Remaining lists only what is left when the cash plan is reconciled, as DaysPageService does with cash in the types.
function planBasis(source: BreakdownSource, totals: CashStatusTotals, rows: CashPlanRow[], remaining: boolean): string {
  const wholePlan = !remaining || totals.projection.basis !== "remaining" || !source.accountTypes.includes("cash");
  const basis = wholePlan
    ? "The whole month's cash plan, matched or not."
    : "Cash plan still to come this month; what is already paid is in cash now.";
  return basis + inferredNote(rows);
}

function startingCash(source: BreakdownSource, totals: CashStatusTotals): Pick<CashStatusBreakdown, "groups" | "basis"> {
  const month = source.currentMonth;
  const start = source.projectedStart;
  if (totals.startingSource === "projected" && start) {
    const lines = [
      part("Cash today", start.todayCash),
      part(`Rest of ${formatMonthDisplay(start.thisMonth, "long")} still to come`, start.restOfThisMonthNet, true),
      ...start.betweenMonths.map(({ month: m, net }) => part(`${formatMonthDisplay(m, "long")} plan`, net, true)),
    ];
    return { groups: [{ heading: "Projected opening", lines, empty: "" }], basis: `${formatMonthDisplay(month)} hasn't started, so it opens where the plan leaves cash at the end of the month before.` };
  }
  const priorMonth = formatMonthDisplay(addMonths(month, -1));
  if (totals.startingSource === "recorded") {
    return {
      groups: [{ heading: "Opening balance", lines: [part(`Cash at the end of ${priorMonth}`, totals.startingCash ?? 0)], empty: "" }],
      basis: `Every cash account's balance when ${priorMonth} closed.`,
    };
  }
  if (totals.startingSource === "worked-back") {
    const lines = [part(titleFor("current-cash", totals), totals.currentCash), part(`Less ${titleFor("actual-net", totals).toLowerCase()}`, -totals.actualNet)];
    return { groups: [{ heading: "Opening balance", lines, empty: "" }], basis: `No balance is recorded before this month, so it is worked back from ${titleFor("current-cash", totals).toLowerCase()}.` };
  }
  return { groups: [{ heading: "Opening balance", lines: [], empty: "No cash history before this month." }], basis: "" };
}

// Opening balances and moves between your own cash accounts change the balance without being revenue or expense.
function currentCash(source: BreakdownSource, totals: CashStatusTotals): Pick<CashStatusBreakdown, "groups" | "basis"> {
  const byAccount = cashAccountsGroup(source, totals.currentCash);
  if (totals.startingSource === "projected") {
    return {
      groups: [{ heading: "Balance", lines: [part("Cash today", totals.currentCash)], empty: "" }, ...byAccount],
      basis: `${formatMonthDisplay(source.currentMonth)} hasn't started yet.${byAccount.length ? ACCOUNTS_BASIS : ""}`,
    };
  }
  const lines = [
    ...(totals.startingCash === null ? [] : [part(titleFor("starting-cash", totals), totals.startingCash)]),
    part(titleFor("actual-revenue", totals), totals.actualRevenue),
    part(titleFor("actual-expense", totals), totals.actualExpense),
  ];
  const other = roundMoney(totals.currentCash - lines.reduce((sum, line) => sum + breakdownLineAmount(line), 0));
  if (other !== 0) lines.push(part("Other cash movements", other));
  return {
    groups: [{ heading: "Parts", lines, empty: "" }, ...byAccount],
    basis: `${titleFor("starting-cash", totals)} plus ${titleFor("actual-revenue", totals).toLowerCase()} and ${titleFor("actual-expense", totals).toLowerCase()}. Other cash movements are opening balances, moves between your own cash accounts and accounts closed this month.${byAccount.length ? ACCOUNTS_BASIS : ""}`,
  };
}

const ACCOUNTS_BASIS = " In your cash accounts lists each open cash account's balance today; closed accounts are left out.";

// Today's open cash accounts restate Current Cash; rows dated after this month are in an account's balance but not yet in the month's (#1888).
function cashAccountsGroup(source: BreakdownSource, total: number): BreakdownGroup[] {
  if (!source.cashAccounts) return [];
  const lines: BreakdownLine[] = source.cashAccounts.map((account) => ({ kind: "part" as const, label: account.name, amount: account.balance, planned: false, source: account.source }));
  const later = roundMoney(total - lines.reduce((sum, line) => sum + breakdownLineAmount(line), 0));
  if (later !== 0) lines.push(part("Rows dated after this month", later));
  return [{ heading: "In your cash accounts", lines, empty: "No open cash accounts.", restatesTotal: true }];
}

function projectedEom(source: BreakdownSource, totals: CashStatusTotals): Pick<CashStatusBreakdown, "groups" | "basis"> {
  const { projectionIncome, projectionExpense } = source.rows.plan;
  if (!totals.baseline) {
    return {
      groups: [{ heading: "Closing balance", lines: [part("Cash at month end", totals.projectedCash)], empty: "" }],
      basis: `${formatMonthDisplay(source.currentMonth)} has closed; nothing is left to come.`,
    };
  }
  const label = totals.baseline.label === "current cash" ? titleFor("current-cash", totals) : "Projected starting cash";
  return {
    groups: [
      { heading: "Starting from", lines: [part(label, totals.baseline.amount)], empty: "" },
      planIn(projectionIncome),
      planOut(projectionExpense),
    ],
    basis: planBasis(source, totals, projectionExpense, true),
  };
}

function plannedEom(source: BreakdownSource, totals: CashStatusTotals): Pick<CashStatusBreakdown, "groups" | "basis"> {
  const { income, expense } = source.rows.plan;
  const label = totals.startingSource === "projected" ? "Projected starting cash" : "Starting cash";
  return {
    groups: [
      { heading: "Starting from", lines: totals.startingCash === null ? [] : [part(label, totals.startingCash)], empty: "No cash history before this month." },
      planIn(income),
      planOut(expense),
    ],
    basis: `Starting cash plus the whole month's cash plan, matched or not: where the month was planned to end.${inferredNote(expense)}`,
  };
}

function groupsFor(cell: CashStatusCell, source: BreakdownSource, totals: CashStatusTotals): Pick<CashStatusBreakdown, "groups" | "basis"> {
  const plan = source.rows.plan;
  switch (cell) {
    case "starting-cash":
      return startingCash(source, totals);
    case "actual-revenue":
      return { groups: [moneyIn(source)], basis: ACTUAL_BASIS };
    case "actual-expense":
      return { groups: [moneyOut(source)], basis: ACTUAL_BASIS };
    case "actual-net":
      return { groups: [moneyIn(source), moneyOut(source)], basis: ACTUAL_BASIS };
    case "current-cash":
      return currentCash(source, totals);
    case "remaining-revenue":
      return { groups: [planIn(plan.projectionIncome)], basis: planBasis(source, totals, plan.projectionIncome, true) };
    case "remaining-expense":
      return { groups: [planOut(plan.projectionExpense)], basis: planBasis(source, totals, plan.projectionExpense, true) };
    case "remaining-net":
      return { groups: [planIn(plan.projectionIncome), planOut(plan.projectionExpense)], basis: planBasis(source, totals, plan.projectionExpense, true) };
    case "projected-eom":
      return projectedEom(source, totals);
    case "original-revenue":
      return { groups: [planIn(plan.income)], basis: planBasis(source, totals, plan.income, false) };
    case "original-expense":
      return { groups: [planOut(plan.expense)], basis: planBasis(source, totals, plan.expense, false) };
    case "original-net":
      return { groups: [planIn(plan.income), planOut(plan.expense)], basis: planBasis(source, totals, plan.expense, false) };
    case "planned-eom":
      return plannedEom(source, totals);
  }
}

function cellTotal(cell: CashStatusCell, totals: CashStatusTotals): number {
  const byCell: Record<CashStatusCell, number> = {
    "starting-cash": totals.startingCash ?? 0,
    "actual-revenue": totals.actualRevenue,
    "actual-expense": totals.actualExpense,
    "actual-net": totals.actualNet,
    "current-cash": totals.currentCash,
    "remaining-revenue": totals.projection.incomeTotal,
    "remaining-expense": totals.projection.expenseTotal,
    "remaining-net": totals.projection.incomeTotal + totals.projection.expenseTotal,
    "projected-eom": totals.projectedCash,
    "original-revenue": totals.originalRevenue,
    "original-expense": totals.originalExpense,
    "original-net": totals.originalNet,
    "planned-eom": totals.plannedCash ?? 0,
  };
  return byCell[cell];
}

const PLANNED_CELLS: ReadonlySet<CashStatusCell> = new Set([
  "remaining-revenue",
  "remaining-expense",
  "remaining-net",
  "original-revenue",
  "original-expense",
  "original-net",
  "planned-eom",
]);

// A closed month's Projected EOM is its closing balance, an actual, as its card shows it.
function isPlanned(cell: CashStatusCell, totals: CashStatusTotals): boolean {
  if (cell === "projected-eom") return totals.baseline !== null;
  if (cell === "starting-cash") return totals.startingSource === "projected";
  return PLANNED_CELLS.has(cell);
}

/** One Cash Status cell's rows, from the same lists and totals the cards show (#1287) */
export function buildCashStatusBreakdown(source: BreakdownSource, cell: CashStatusCell): CashStatusBreakdown {
  if (!shownCashStatusCells(source).has(cell)) throw new NotFoundError("Cash figure");
  const totals = cashStatusTotals(source);
  return {
    cell,
    title: cashStatusCellTitle(cell, totals.projection.basis),
    month: source.currentMonth,
    total: cellTotal(cell, totals),
    planned: isPlanned(cell, totals),
    ...groupsFor(cell, source, totals),
    ...(cell === "actual-net" && source.rows.gap && { planGap: source.rows.gap }),
  };
}
