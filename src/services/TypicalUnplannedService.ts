import { MonthlyReconciliation, TransactionWithMatch } from "../models/Reconciliation";
import { addMonths, getMonthEndDate, getMonthStartDate } from "../utils/dateUtils";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { TYPICAL_UNPLANNED_MIN_MONTHS, TYPICAL_UNPLANNED_WINDOW_MONTHS } from "../models/Forecast";

export { TYPICAL_UNPLANNED_MIN_MONTHS, TYPICAL_UNPLANNED_WINDOW_MONTHS };

export interface TypicalUnplanned {
  /** Average monthly spending in categories with no forecast; null under the minimum history. */
  monthly: number | null;
  monthsOfHistory: number;
  fromDate: string;
  toDate: string;
}

type Reconciler = {
  getMonthlyReconciliation(month: string, accountTypes: string[]): Promise<MonthlyReconciliation>;
};

type PlannedCategories = {
  getPlannedCategories(fromMonth: string, accountTypes: string[]): Promise<string[]>;
};

type ReconciledMonth = Pick<MonthlyReconciliation, "transactions"> &
  Partial<Pick<MonthlyReconciliation, "transfer_suggestions">>;

interface UnforecastSpending {
  rows: TransactionWithMatch[];
  monthsOfHistory: number;
}

function windowMonths(currentMonth: string): string[] {
  return Array.from({ length: TYPICAL_UNPLANNED_WINDOW_MONTHS }, (_, i) =>
    addMonths(currentMonth, i - TYPICAL_UNPLANNED_WINDOW_MONTHS),
  );
}

// History rows predate the plan, so they would read as all unplanned.
function plannableRows(month: ReconciledMonth): TransactionWithMatch[] {
  return month.transactions.filter((t) => !t.history);
}

function unplannedRows(month: ReconciledMonth): TransactionWithMatch[] {
  const transferLegs = new Set(
    (month.transfer_suggestions ?? []).flatMap((s) => [s.out.transaction_id, s.into.transaction_id]),
  );
  return plannableRows(month).filter((t) => !t.is_matched && !transferLegs.has(t.transaction_id));
}

function netByCategory(rows: TransactionWithMatch[]): Map<string, number> {
  const nets = new Map<string, number>();
  for (const row of rows) nets.set(row.category, (nets.get(row.category) ?? 0) + row.amount);
  return nets;
}

// Only spending counts: a category netting to income is never added on top of the plan.
function spendingRows(rows: TransactionWithMatch[], planned: Set<string>): TransactionWithMatch[] {
  const candidates = rows.filter((t) => !isUncategorized(t.category) && !planned.has(t.category));
  const nets = netByCategory(candidates);
  return candidates.filter((t) => (nets.get(t.category) ?? 0) < 0);
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100 + 0;
}

export class TypicalUnplannedService {
  constructor(
    private reconciliationService: Reconciler,
    private plannedCategories: PlannedCategories,
  ) {}

  private async unforecastSpending(currentMonth: string, accountTypes: string[]): Promise<UnforecastSpending> {
    const months: ReconciledMonth[] = await Promise.all(
      windowMonths(currentMonth).map((month) => this.reconciliationService.getMonthlyReconciliation(month, accountTypes)),
    );
    const withHistory = months.filter((m) => plannableRows(m).length > 0);
    const planned = new Set(await this.plannedCategories.getPlannedCategories(currentMonth, accountTypes));
    return { rows: spendingRows(withHistory.flatMap(unplannedRows), planned), monthsOfHistory: withHistory.length };
  }

  async getTypicalUnplanned(currentMonth: string, accountTypes: string[]): Promise<TypicalUnplanned> {
    const { rows, monthsOfHistory } = await this.unforecastSpending(currentMonth, accountTypes);
    const total = rows.reduce((sum, t) => sum + t.amount, 0);
    const window = windowMonths(currentMonth);
    return {
      monthly: monthsOfHistory >= TYPICAL_UNPLANNED_MIN_MONTHS ? roundCents(total / monthsOfHistory) : null,
      monthsOfHistory,
      fromDate: getMonthStartDate(window[0]),
      toDate: getMonthEndDate(window[window.length - 1]),
    };
  }

  /** One month's charges in categories no plan item covers: the month in review's Unplanned (#2631) */
  async getUnplannedCharges(month: string, accountTypes: string[]): Promise<{ count: number; amount: number }> {
    const [reconciled, planned] = await Promise.all([
      this.reconciliationService.getMonthlyReconciliation(month, accountTypes),
      this.plannedCategories.getPlannedCategories(month, accountTypes),
    ]);
    const rows = spendingRows(unplannedRows(reconciled), new Set(planned));
    return { count: rows.filter((t) => t.amount < 0).length, amount: roundCents(-rows.reduce((sum, t) => sum + t.amount, 0)) };
  }

  async getUnplannedTransactionIds(currentMonth: string, accountTypes: string[]): Promise<number[]> {
    const { rows } = await this.unforecastSpending(currentMonth, accountTypes);
    return rows.map((t) => t.transaction_id);
  }
}
