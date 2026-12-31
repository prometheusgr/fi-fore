import type { Request } from "express";
import { servicesFor } from "../core/requestServices";
import type { Transaction } from "../models/Transaction";
import type { TransactionStatus } from "../models/TransactionStatus";
import { NO_TRANSACTION_LABELS } from "../models/Label";
import { bankRowFields } from "../services/transactionStatus";
import type { TransactionsPageRow } from "../views/components/TransactionsPageRow";

/** The Transactions page's rows as the compact shared row reads them: bucket, Days' status and labels (#2428) */
export async function transactionsPageRows(
  req: Request,
  transactions: Transaction[],
  highlight?: number,
  known?: Map<number, TransactionStatus>,
): Promise<TransactionsPageRow[]> {
  const services = servicesFor(req);
  const rows = await services.get("budgetRuleService").labelBuckets(transactions.map(bankRowFields));
  const [statuses, labels] = await Promise.all([
    known ?? services.get("reconciliationService").transactionStatuses(transactions),
    services.get("labelService").labelsForTransactions(transactions.map((t) => t.id)),
  ]);
  return rows.map((transaction) => ({
    transaction,
    status: statuses.get(transaction.transaction_id),
    labels: labels.get(transaction.transaction_id) ?? NO_TRANSACTION_LABELS,
    highlighted: transaction.transaction_id === highlight,
  }));
}
