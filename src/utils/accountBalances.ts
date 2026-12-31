import { UnifiedMonthlySummaryData } from "../models/MonthlySummary";
import { CategoryPlan, MonthlyForecast, planItemLabel } from "../models/Forecast";
import { MonthlyReconciliation } from "../models/Reconciliation";
import { getCurrentMonth } from "./dateUtils";
import { openItemsStillToCome, PaidPlanSource } from "./paidPlanItems";
import { roundMoney } from "./moneyUtils";
import type { PaidCardPayment, ProjectedCardPayment } from "../models/CardPaymentPattern";
import type { CashPlanRow, CashPlanRows } from "../models/CashStatusBreakdown";
import { PlanItemDue, planItemDueDate } from "./overduePlanItems";

import { AccountType, accountTypeOf } from "../models/Account";
export interface AccountBalance {
  actual: number;
  forecast: number;
}

export interface AccountBalances {
  cash: AccountBalance;
  credit: AccountBalance;
  investment: AccountBalance;
}

type PlanFlow = Pick<CashPlanRows, "income" | "expense">;
type MonthPlanItemDue = PlanItemDue & { month: string };

function planRow(
  kind: CashPlanRow["kind"],
  item: { notes?: string; category: string },
  amount: number,
  planned: number | null,
): CashPlanRow {
  const label = planItemLabel(item);
  return { kind, label, detail: label === item.category ? null : item.category, date: null, amount, planned };
}

function wholePlanRows(forecast: MonthlyForecast): PlanFlow {
  const row = (item: MonthlyForecast["income"]["items"][number]) =>
    planRow(item.forecast_type === "category" ? "budget" : "item", item, item.amount, null);
  return { income: forecast.income.items.map(row), expense: forecast.expenses.items.map(row) };
}

function remainingCashPlanRows(month: string, forecast: MonthlyForecast, thisMonth: string): PlanFlow {
  return month < thisMonth ? { income: [], expense: [] } : wholePlanRows(forecast);
}

// income/expense is the month's whole plan; projection* is what Projected EOM adds to current cash (#884, #890, #1287, #2256).
export function cashStatusPlanRows(
  month: string,
  forecast: MonthlyForecast,
  reconciliation?: PaidPlanSource,
  due?: PlanItemDue,
  thisMonth: string = getCurrentMonth(),
): CashPlanRows {
  const remaining =
    reconciliation && month === thisMonth
      ? remainingPlanRowsByFlow(reconciliation, "cash", due && { ...due, month })
      : remainingCashPlanRows(month, forecast, thisMonth);
  return { ...wholePlanRows(forecast), projectionIncome: remaining.income, projectionExpense: remaining.expense };
}

type CardPaymentFacts = Pick<ProjectedCardPayment, "cardAccountId" | "cardName" | "date" | "amount"> & { sourceAccountName: string | null };

function cardPaymentRow(payment: CardPaymentFacts, mark: Pick<CashPlanRow, "overdue" | "paid" | "card">): CashPlanRow {
  return {
    kind: "card-payment",
    label: `Card payment, ${payment.cardName}`,
    detail: payment.sourceAccountName,
    date: payment.date,
    amount: -payment.amount,
    planned: null,
    ...mark,
  };
}

// An inferred card payment is one more cash expense in the month's plan; Projected EOM takes only those still to come (#1865, #2260).
export function withCardPaymentRows(rows: CashPlanRows, payments: ProjectedCardPayment[], paid: PaidCardPayment[] = []): CashPlanRows {
  const paymentRows = payments.map((payment) =>
    cardPaymentRow(payment, { card: { id: payment.cardAccountId, name: payment.cardName }, ...(payment.overdue ? { overdue: true as const } : {}) }),
  );
  const paidRows = paid.map((payment) => cardPaymentRow(payment, { paid: true }));
  return {
    ...rows,
    expense: [...rows.expense, ...paidRows, ...paymentRows],
    projectionExpense: [...rows.projectionExpense, ...paymentRows],
  };
}

const sumRows = (rows: CashPlanRow[]) => rows.reduce((sum, row) => sum + row.amount, 0);

// The month's whole cash plan net, as a past month's Forecast Net card adds it; actuals are set against it (#1288).
export function wholeMonthPlanNet(rows: CashPlanRows): number {
  return roundMoney(sumRows(rows.income) + sumRows(rows.expense));
}

// Every Cash Status plan total is the sum of the rows its breakdown lists (#1287).
export function cashForecastFromRows(month: string, rows: CashPlanRows, thisMonth: string = getCurrentMonth()) {
  const totals = {
    incomeTotal: sumRows(rows.income),
    expenseTotal: sumRows(rows.expense),
    incomeItemCount: rows.income.length,
    expenseItemCount: rows.expense.length,
    projectionIncomeTotal: sumRows(rows.projectionIncome),
    projectionExpenseTotal: sumRows(rows.projectionExpense),
  };
  if (month === thisMonth) return { ...totals, projectionBasis: "remaining" as const };
  return { ...totals, projectionBasis: month < thisMonth ? ("closed" as const) : ("plan" as const) };
}


// Today's balance already holds what was matched or spent, so only open items and unspent budgets are still to come.
export function remainingPlanNet(reconciliation: PaidPlanSource): number {
  const openItems = openItemsStillToCome(reconciliation).reduce(
    (sum, { stillToCome }) => sum + stillToCome,
    0,
  );
  const unspentBudgets = (reconciliation.category_forecast_aggregations ?? []).reduce(
    (sum, { forecastAmount, actualTotal }) => sum + budgetStillToCome(forecastAmount, actualTotal),
    0,
  );
  return openItems + unspentBudgets;
}

// Dated on its due day for still-to-come (#2337); past it, overdue yet still counted (#1891); a delayed-in one keeps its day but was put off on purpose, so never overdue (#2366).
function withDueDate(row: CashPlanRow, item: { forecast_id: number; delayed_from?: string }, due: MonthPlanItemDue | undefined): CashPlanRow {
  if (!due) return row;
  const dueDate = planItemDueDate(due.month, due.lastPaidDates.get(item.forecast_id));
  if (dueDate === null) return row;
  return dueDate < due.today && !item.delayed_from ? { ...row, date: dueDate, overdue: true } : { ...row, date: dueDate };
}

// One account type's plan still to come this month, money in and out apart; paid items are already in today's balance (#1262).
export function remainingPlanRowsByFlow(
  reconciliation: PaidPlanSource,
  accountType: string,
  due?: MonthPlanItemDue,
): PlanFlow {
  const flow: PlanFlow = { income: [], expense: [] };
  const add = (type: string | undefined, row: CashPlanRow) => {
    if (accountTypeOf(type) !== accountType || row.amount === 0) return;
    (row.amount > 0 ? flow.income : flow.expense).push(row);
  };
  const partOf = (left: number, planned: number) => (roundMoney(left) === roundMoney(planned) ? null : planned);
  for (const { item, stillToCome } of openItemsStillToCome(reconciliation)) {
    add(item.account_type, withDueDate(planRow("item", item, stillToCome, partOf(stillToCome, item.forecasted_amount)), item, due));
  }
  for (const { forecast, forecastAmount, actualTotal } of reconciliation.category_forecast_aggregations ?? []) {
    const left = budgetStillToCome(forecastAmount, actualTotal);
    add(forecast.account_type, planRow("budget", forecast, left, partOf(left, forecastAmount)));
  }
  return flow;
}

function budgetStillToCome(forecastAmount: number, actualTotal: number): number {
  const left = forecastAmount - actualTotal;
  return forecastAmount < 0 ? Math.min(0, left) : Math.max(0, left);
}

type AlreadyPaidSource = PaidPlanSource & Pick<MonthlyReconciliation, "forecast_items">;

// The month's plan already in today's balances: matched items, paid parts of open items, spent parts of budgets (#1388).
function planAlreadyInBalanceBy(
  reconciliation: AlreadyPaidSource,
  keyOf: (item: { account_type?: string; category: string }) => string | null,
): Record<string, number> {
  const byKey: Record<string, number> = {};
  const add = (item: { account_type?: string; category: string }, amount: number) => {
    const key = keyOf(item);
    if (key !== null) byKey[key] = (byKey[key] ?? 0) + amount;
  };
  for (const item of reconciliation.forecast_items) {
    if (item.is_matched && item.forecast_type !== "category") add(item, item.forecasted_amount);
  }
  for (const { item, stillToCome } of openItemsStillToCome(reconciliation)) {
    add(item, item.forecasted_amount - stillToCome);
  }
  for (const { forecast, forecastAmount, actualTotal } of reconciliation.category_forecast_aggregations ?? []) {
    add(forecast, forecastAmount - budgetStillToCome(forecastAmount, actualTotal));
  }
  return byKey;
}

export function planAlreadyInBalanceByType(reconciliation: AlreadyPaidSource): Record<string, number> {
  return planAlreadyInBalanceBy(reconciliation, (item) => accountTypeOf(item.account_type));
}

export function planAlreadyInBalanceByCategory(reconciliation: AlreadyPaidSource): CategoryPlan {
  return {
    all: planAlreadyInBalanceBy(reconciliation, (item) => item.category),
    investment: planAlreadyInBalanceBy(reconciliation, (item) =>
      accountTypeOf(item.account_type) === AccountType.INVESTMENT ? item.category : null,
    ),
  };
}

// Cumulative balances list only months with transactions, so a quiet month carries the last one (#662).
export function balanceAtEndOf(
  monthlyBalances: Array<{ month: string; account_type: string; balance: number }>,
  accountType: string,
  month: string,
): number | null {
  let latest: { month: string; balance: number } | null = null;
  for (const entry of monthlyBalances) {
    if (
      entry.account_type === accountType &&
      entry.month <= month &&
      (!latest || entry.month > latest.month)
    ) {
      latest = entry;
    }
  }
  return latest ? latest.balance : null;
}

/** Balances per account type for the month's actual and forecast columns */
export function buildAccountBalances(
  summary: UnifiedMonthlySummaryData,
  month: string,
): AccountBalances {
  const activeCol = summary.columns.find(
    (c) => c.month === month && (c.type === "active" || c.type === "opening"),
  );
  const forecastCol = summary.columns.find(
    (c) => c.month === month && c.type === "forecast",
  );

  const balance = (type: string) => ({
    actual: activeCol
      ? summary.accountBalances.get(type)?.get(activeCol.key) || 0
      : 0,
    forecast: forecastCol
      ? summary.accountBalances.get(type)?.get(forecastCol.key) || 0
      : 0,
  });

  return {
    cash: balance("cash"),
    credit: balance("credit"),
    investment: balance("investment"),
  };
}
