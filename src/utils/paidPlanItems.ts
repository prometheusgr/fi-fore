import { MonthlyReconciliation } from "../models/Reconciliation";
import { roundMoney } from "./moneyUtils";
import { isOtherPayee } from "../services/matchScore";

export type PaidPlanSource = Pick<
  MonthlyReconciliation,
  "unmatched_forecasts" | "unmatched_transactions" | "category_forecast_aggregations"
> &
  Partial<Pick<MonthlyReconciliation, "transfer_suggestions" | "reviewed_transactions">>;

type OpenItem = MonthlyReconciliation["unmatched_forecasts"][number];

// A charge's share of an open item it paid, as a positive amount (#1288).
export interface PaidShare {
  transactionId: number;
  amount: number;
}

export interface OpenItemStillToCome {
  item: OpenItem;
  stillToCome: number;
  paidBy: PaidShare[];
}

interface Payment {
  transactionId: number;
  category: string;
  description?: string;
  path: string[];
  sign: number;
  left: number;
}

const pathOf = (category: string, categoryPath?: string) =>
  (categoryPath ?? category ?? "").split(" > ").map((segment) => segment.trim());

// A charge under the item's category (Housing > Rent for a Housing item) falls inside the plan; one on a parent may be anything else.
function isUnder(paymentPath: string[], itemPath: string[]): boolean {
  return itemPath.length < paymentPath.length && itemPath.every((segment, i) => segment === paymentPath[i]);
}

function transferLegIds(source: PaidPlanSource): Set<number> {
  return new Set((source.transfer_suggestions ?? []).flatMap((s) => [s.out.transaction_id, s.into.transaction_id]));
}

// Reviewed charges count in actuals too, so they pay (#1378); a suggested transfer leg moved money between own accounts and paid nothing.
function unmatchedPayments(source: PaidPlanSource): Payment[] {
  const budgeted = new Set((source.category_forecast_aggregations ?? []).map((a) => a.forecast.category));
  const transferLegs = transferLegIds(source);
  return [...(source.unmatched_transactions ?? []), ...(source.reviewed_transactions ?? [])]
    .filter((txn) => txn.amount !== 0 && !budgeted.has(txn.category) && !transferLegs.has(txn.transaction_id))
    .map((txn) => ({
      transactionId: txn.transaction_id,
      category: txn.category,
      description: txn.description,
      path: pathOf(txn.category, txn.category_path),
      sign: Math.sign(txn.amount),
      left: Math.abs(txn.amount),
    }));
}

function payFrom(payments: Payment[], amount: number, paidBy: PaidShare[]): number {
  let paid = 0;
  for (const payment of payments) {
    const take = Math.min(payment.left, amount - paid);
    if (take > 0) paidBy.push({ transactionId: payment.transactionId, amount: take });
    payment.left = roundMoney(payment.left - take);
    paid = roundMoney(paid + take);
    if (paid >= amount) break;
  }
  return paid;
}

// An unmatched charge is already in actuals and today's cash, so it pays its category's open plan item, whatever its date (#1366, #1377).
export function openItemsStillToCome(source: PaidPlanSource): OpenItemStillToCome[] {
  const payments = unmatchedPayments(source);
  return source.unmatched_forecasts.map((item) => {
    const sign = Math.sign(item.forecasted_amount);
    const itemPath = pathOf(item.category, item.category_path);
    const candidates = payments.filter((p) => p.sign === sign && p.left > 0 && !isOtherPayee(p.description, item.notes));
    const own = candidates.filter((p) => p.category === item.category);
    const related = candidates.filter((p) => p.category !== item.category && isUnder(p.path, itemPath));
    const due = Math.abs(item.forecasted_amount);
    const paidBy: PaidShare[] = [];
    const paidOwn = payFrom(own, due, paidBy);
    const paid = roundMoney(paidOwn + payFrom(related, roundMoney(due - paidOwn), paidBy));
    return { item, stillToCome: roundMoney(item.forecasted_amount - sign * paid), paidBy };
  });
}
