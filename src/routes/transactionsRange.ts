import type { Request } from "express";
import { servicesFor } from "../core/requestServices";
import type { TransactionFilters } from "../repositories/TransactionFilterBuilder";
import type { ShowCounts, ShowGroup, TransactionStatus } from "../models/TransactionStatus";
import { countByShow, rangeTotals, rowsShown, type RangeTotals } from "../services/transactionsRange";

export interface TransactionsRange {
  /** Every filtered row's status, so the page's rows read theirs without a second reconciliation (#2443) */
  statuses: Map<number, TransactionStatus>;
  counts: ShowCounts;
  totals: RangeTotals;
  /** The rows the picked Show chip keeps; absent when none is picked */
  shownIds?: number[];
}

/** The Show chips and range line over every row the filters keep, from #2428's status tags (#2429) */
export async function loadTransactionsRange(req: Request, filters: TransactionFilters, show: ShowGroup | undefined): Promise<TransactionsRange> {
  const services = servicesFor(req);
  const budgetRules = services.get("budgetRuleService");
  const rows = await budgetRules.labelBuckets(await services.get("transactionService").getRangeRows(filters));
  const [statuses, { income }] = await Promise.all([
    services.get("reconciliationService").transactionStatuses(rows),
    budgetRules.getSavingsBuckets(),
  ]);
  const shown = rowsShown(rows, statuses, show);
  return {
    statuses,
    counts: countByShow(rows, statuses),
    totals: rangeTotals(shown, new Set(income)),
    shownIds: show ? shown.map((row) => row.id) : undefined,
  };
}
