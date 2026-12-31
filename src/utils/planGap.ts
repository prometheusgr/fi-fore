import type {
  CashChurnTransaction,
  CashPlanRow,
  PlanGap,
  PlanGapGroup,
  PlanGapKind,
  PlanGapLine,
} from "../models/CashStatusBreakdown";
import { isDelayedOrCancelled, type ForecastItemWithMatch, type MonthlyReconciliation } from "../models/Reconciliation";
import { planItemLabel } from "../models/Forecast";
import { AccountType, accountTypeOf } from "../models/Account";
import { openItemsStillToCome } from "./paidPlanItems";
import { roundMoney } from "./moneyUtils";
import type { PaidCardPayment } from "../models/CardPaymentPattern";

// Five rows per kind keep the dialog short on a phone; the rest add up in one "and N more" line.
export const PLAN_GAP_ROWS_SHOWN = 5;

export type PlanGapReconciliation = Pick<
  MonthlyReconciliation,
  | "transactions"
  | "forecast_items"
  | "unmatched_forecasts"
  | "unmatched_transactions"
  | "reviewed_forecasts"
  | "reviewed_transactions"
  | "category_forecast_aggregations"
  | "transfer_suggestions"
>;

export interface PlanGapSource {
  month: string;
  monthOpen: boolean;
  churn: CashChurnTransaction[];
  reconciliation: PlanGapReconciliation;
  planNet: number;
  cardPayments: CashPlanRow[];
  paidCardPayments: Pick<PaidCardPayment, "transactionId">[];
}

// What each cash row still has to explain; a row counts once, against the first plan line that claims it.
interface Ledger {
  rows: Map<number, CashChurnTransaction>;
  left: Map<number, number>;
}

const isCash = (type?: string) => accountTypeOf(type) === AccountType.CASH;
const sumMoney = (amounts: number[]) => roundMoney(amounts.reduce((sum, amount) => sum + amount, 0));
const largest = (rows: CashChurnTransaction[]) => rows.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));

function line(kind: PlanGapKind, label: string, amount: number, extra: Partial<PlanGapLine> = {}): PlanGapLine {
  return {
    kind,
    label,
    amount: roundMoney(amount),
    date: null,
    accountName: null,
    transferAccountName: null,
    planned: null,
    actual: null,
    budget: false,
    inferred: false,
    item: null,
    ...extra,
  };
}

// The row it is listed under on Days, so the line can link there.
function rowFacts(rows: CashChurnTransaction[]): Partial<PlanGapLine> {
  if (rows.length === 0) return {};
  const row = largest(rows);
  return { date: row.date, accountName: row.accountName };
}

const planItemKey = (item: Pick<ForecastItemWithMatch, "forecast_id" | "delayed_from">) =>
  `f${item.forecast_id}${item.delayed_from ? `-${item.delayed_from}` : ""}`;

function planned(kind: "off-amount" | "missing", label: string, plan: number, actualRows: CashChurnTransaction[], actual: number, extra: Partial<PlanGapLine>) {
  const facts = kind === "off-amount" ? { ...rowFacts(actualRows), actual } : {};
  return line(kind, label, actual - plan, { planned: plan, ...facts, ...extra });
}

function matchedLines(source: PlanGapSource, ledger: Ledger): PlanGapLine[] {
  const plans = new Map<number, ForecastItemWithMatch[]>();
  for (const item of source.reconciliation.forecast_items) {
    if (!item.is_matched || item.forecast_type === "category" || !isCash(item.account_type)) continue;
    plans.set(item.forecast_id, [...(plans.get(item.forecast_id) ?? []), item]);
  }
  const matched = new Map<number, CashChurnTransaction[]>();
  for (const txn of source.reconciliation.transactions) {
    const elsewhere = txn.matched_forecast_month !== undefined && txn.matched_forecast_month !== source.month;
    const row = ledger.rows.get(txn.transaction_id);
    if (!txn.is_matched || txn.forecast_id === undefined || elsewhere || !row || !plans.has(txn.forecast_id)) continue;
    matched.set(txn.forecast_id, [...(matched.get(txn.forecast_id) ?? []), row]);
  }
  return [...matched].map(([forecastId, rows]) => {
    rows.forEach((row) => ledger.left.set(row.id, 0));
    const items = plans.get(forecastId)!;
    const plan = sumMoney(items.map((item) => item.forecasted_amount));
    return planned("off-amount", planItemLabel(items[0]), plan, rows, sumMoney(rows.map((row) => row.amount)), { item: `t${largest(rows).id}` });
  });
}

// A transaction matched to a plan line still sits in its budget's category; it counts once, against the line (docs/MULTI_MATCH_SPEC.md §4).
function budgetLines(source: PlanGapSource, ledger: Ledger): PlanGapLine[] {
  return (source.reconciliation.category_forecast_aggregations ?? [])
    .filter(({ forecast }) => isCash(forecast.account_type) && !isDelayedOrCancelled(forecast))
    .map(({ forecast, transactions, forecastAmount }) => {
      const rows = transactions
        .map((txn) => ledger.rows.get(txn.transaction_id))
        .filter((row): row is CashChurnTransaction => !!row && ledger.left.get(row.id) === row.amount);
      rows.forEach((row) => ledger.left.set(row.id, 0));
      const actual = sumMoney(rows.map((row) => row.amount));
      const kind = rows.length > 0 ? "off-amount" : "missing";
      return planned(kind, planItemLabel(forecast), forecastAmount, rows, actual, { budget: true, item: `b${forecast.forecast_id}` });
    });
}

// An unmatched charge in an open item's category pays it (paidPlanItems.ts); only cash charges count here.
function openItemLines(source: PlanGapSource, ledger: Ledger): PlanGapLine[] {
  return openItemsStillToCome(source.reconciliation)
    .filter(({ item }) => isCash(item.account_type))
    .map(({ item, paidBy }) => {
      const sign = Math.sign(item.forecasted_amount);
      const shares = paidBy.filter((share) => ledger.rows.has(share.transactionId));
      for (const share of shares) {
        ledger.left.set(share.transactionId, roundMoney(ledger.left.get(share.transactionId)! - sign * share.amount));
      }
      const rows = shares.map((share) => ledger.rows.get(share.transactionId)!);
      const actual = roundMoney(sign * sumMoney(shares.map((share) => share.amount)));
      const kind = shares.length > 0 ? "off-amount" : "missing";
      return planned(kind, planItemLabel(item), item.forecasted_amount, rows, actual, { item: planItemKey(item) });
    });
}

function reviewedLines(source: PlanGapSource): PlanGapLine[] {
  return (source.reconciliation.reviewed_forecasts ?? [])
    .filter((item) => !item.is_matched && isCash(item.account_type))
    .map((item) => planned("missing", planItemLabel(item), item.forecasted_amount, [], 0, { item: planItemKey(item) }));
}

// A paid card payment is planned at what it paid, so its cash row is explained and leaves no line (#2260).
function claimPaidCardPayments(source: PlanGapSource, ledger: Ledger): void {
  for (const { transactionId } of source.paidCardPayments) {
    const row = ledger.rows.get(transactionId);
    if (row && ledger.left.get(transactionId) === row.amount) ledger.left.set(transactionId, 0);
  }
}

function cardPaymentLines(source: PlanGapSource): PlanGapLine[] {
  return source.cardPayments.filter((row) => !row.paid).map((row) => line("missing", row.label, -row.amount, { planned: row.amount, date: row.date, inferred: true }));
}

function unplannedLines(ledger: Ledger): PlanGapLine[] {
  return [...ledger.rows.values()].map((row) =>
    line("unplanned", row.description, ledger.left.get(row.id)!, {
      date: row.date,
      accountName: row.accountName,
      transferAccountName: row.transferAccountName,
      actual: row.amount,
      item: row.transferAccountName ? null : `t${row.id}`,
    }),
  );
}

function groupOf(kind: PlanGapKind, lines: PlanGapLine[]): PlanGapGroup {
  const listed = lines.filter((l) => l.amount !== 0).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const rest = listed.slice(PLAN_GAP_ROWS_SHOWN);
  return {
    kind,
    lines: listed.slice(0, PLAN_GAP_ROWS_SHOWN),
    more: rest.length > 0 ? { count: rest.length, amount: sumMoney(rest.map((l) => l.amount)) } : null,
    total: sumMoney(listed.map((l) => l.amount)),
  };
}

/** Actual net against the month's whole cash plan, row by row; what no row explains is `other`, so the parts add up (#1288) */
export function buildPlanGap(source: PlanGapSource): PlanGap {
  const ledger: Ledger = {
    rows: new Map(source.churn.map((row) => [row.id, row])),
    left: new Map(source.churn.map((row) => [row.id, row.amount])),
  };
  const matched = matchedLines(source, ledger);
  claimPaidCardPayments(source, ledger);
  const planLines = [
    ...matched,
    ...budgetLines(source, ledger),
    ...openItemLines(source, ledger),
    ...reviewedLines(source),
    ...cardPaymentLines(source),
  ];
  const byKind = (kind: PlanGapKind, lines: PlanGapLine[]) => groupOf(kind, lines.filter((l) => l.kind === kind));
  const groups = [
    byKind("unplanned", unplannedLines(ledger)),
    byKind("off-amount", planLines),
    byKind("missing", planLines),
  ];
  const actualNet = sumMoney(source.churn.map((row) => row.amount));
  const delta = roundMoney(actualNet - source.planNet);
  return {
    month: source.month,
    monthOpen: source.monthOpen,
    actualNet,
    planNet: roundMoney(source.planNet),
    delta,
    groups,
    other: roundMoney(delta - sumMoney(groups.map((g) => g.total))),
  };
}
