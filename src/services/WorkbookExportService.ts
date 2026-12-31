import type { ForecastItem } from "../models/Forecast";
import { planItemLabel } from "../models/Forecast";
import { accountTypeOf, type Account, type AccountType } from "../models/Account";
import type { ExportTransactionRow } from "../models/Transaction";
import { countsTowardPlan, type MonthlyReconciliation } from "../models/Reconciliation";
import { buildIncomeCategorySet, countsAsIncome } from "../utils/CategoryClassificationUtils";
import { getCurrentMonth } from "../utils/dateUtils";
import type { CellValue, SheetColumn, WorkbookSheet } from "../utils/xlsxWorkbook";
import { renderReading, type Reading } from "./readings";
import type { ForecastService } from "./ForecastService";
import type { ReconciliationService } from "./ReconciliationService";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { ReadingsService } from "./ReadingsService";
import type { CategoryService } from "./CategoryService";
import type { AllLabelNames, LabelService } from "./LabelService";
import type { TransactionRepository } from "../repositories/TransactionRepository";
import type { AccountRepository } from "../repositories/AccountRepository";

// One workbook a household can do its own math on: plan, the year's months, transactions, readings (#1302).
export interface WorkbookExportDeps {
  forecastService: Pick<ForecastService, "getAllForecastItems">;
  reconciliationService: Pick<ReconciliationService, "getMonthlyReconciliation">;
  budgetRuleService: Pick<BudgetRuleService, "labelBuckets">;
  readingsService: Pick<ReadingsService, "monthReadings">;
  categoryService: Pick<CategoryService, "getCategoryTree">;
  transactionRepository: Pick<TransactionRepository, "getExportRows" | "getTransactionMonthRange">;
  accountRepository: Pick<AccountRepository, "getAllAccounts">;
  labelService: Pick<LabelService, "allLabelNames">;
}

const PLAN_COLUMNS: SheetColumn[] = [
  { header: "Name", kind: "text", width: 24 },
  { header: "Transaction matching text", kind: "text", width: 28 },
  { header: "Category", kind: "text", width: 22 },
  { header: "Bucket", kind: "text", width: 12 },
  { header: "Amount", kind: "money" },
  { header: "Frequency", kind: "text", width: 12 },
  { header: "Every N months", kind: "number" },
  { header: "Start month", kind: "month" },
  { header: "End month", kind: "month" },
  { header: "Account type", kind: "text" },
  { header: "Kind", kind: "text" },
  { header: "What-if", kind: "text", width: 20 },
  { header: "Labels", kind: "text", width: 24 },
];

const MONTH_COLUMNS: SheetColumn[] = [
  { header: "Month", kind: "month", width: 12 },
  { header: "Row", kind: "text", width: 10 },
  { header: "Flow", kind: "text", width: 10 },
  { header: "Category", kind: "text", width: 22 },
  { header: "Bucket", kind: "text", width: 12 },
  { header: "Planned", kind: "money" },
  { header: "Actual", kind: "money" },
  { header: "Difference", kind: "money" },
];

const TRANSACTION_COLUMNS: SheetColumn[] = [
  { header: "Date", kind: "date", width: 12 },
  { header: "Description", kind: "text", width: 40 },
  { header: "Amount", kind: "money" },
  { header: "Category", kind: "text", width: 22 },
  { header: "Bucket", kind: "text", width: 12 },
  { header: "Account", kind: "text", width: 18 },
  { header: "Account type", kind: "text" },
  { header: "Matched plan item", kind: "text", width: 28 },
  { header: "Transfer", kind: "text", width: 10 },
  { header: "Labels", kind: "text", width: 24 },
];

const READING_COLUMNS: SheetColumn[] = [
  { header: "Month", kind: "month", width: 12 },
  { header: "Basis", kind: "text", width: 10 },
  { header: "Bucket", kind: "text", width: 12 },
  { header: "Share of income", kind: "percent" },
  { header: "Standard", kind: "percent" },
  { header: "Gap (points)", kind: "number" },
  { header: "Months running", kind: "number" },
  { header: "Reading", kind: "text", width: 80 },
];

// The file names an account by type and order, never by its name: names carry bank names and digits (#619's rule).
const ACCOUNT_LABEL_BY_TYPE: Record<AccountType, string> = {
  cash: "Cash account",
  credit: "Credit card",
  investment: "Investment account",
};
const UNLINKED_ACCOUNT_LABEL = "Unlinked account";

interface CategoryAmounts {
  flow: "Income" | "Expenses";
  category: string;
  planned: number;
  actual: number;
}

const roundCents = (amount: number) => Math.round(amount * 100) / 100 + 0;

function monthsOf(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

function yearOf(month: string | null | undefined): number | null {
  return month ? Number(month.slice(0, 4)) : null;
}

/** Each account's export label, "Cash account 1", numbered per type in the order the accounts were added */
export function accountLabels(accounts: Pick<Account, "id" | "account_type">[]): Map<number, string> {
  const counts = new Map<string, number>();
  const labels = new Map<number, string>();
  for (const account of [...accounts].sort((a, b) => a.id - b.id)) {
    const base = ACCOUNT_LABEL_BY_TYPE[accountTypeOf(account.account_type)];
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    labels.set(account.id, `${base} ${n}`);
  }
  return labels;
}

/** A month's planned and actual amounts per category and flow, from the rows its totals are summed from */
export function categoryAmounts(reconciliation: MonthlyReconciliation, incomeNames: Set<string>): CategoryAmounts[] {
  const byKey = new Map<string, CategoryAmounts>();
  const add = (category: string, amount: number, field: "planned" | "actual") => {
    const flow = countsAsIncome(category, amount, incomeNames) ? "Income" : "Expenses";
    const key = `${flow}\u0000${category}`;
    const row = byKey.get(key) ?? { flow, category, planned: 0, actual: 0 };
    row[field] += amount;
    byKey.set(key, row);
  };
  for (const forecast of reconciliation.forecast_items.filter(countsTowardPlan)) {
    add(forecast.category, forecast.forecasted_amount, "planned");
  }
  for (const transaction of reconciliation.transactions) add(transaction.category, transaction.amount, "actual");
  return [...byKey.values()].sort((a, b) => a.flow.localeCompare(b.flow) || a.category.localeCompare(b.category));
}

function totalRows(month: string, { summary }: MonthlyReconciliation): CellValue[][] {
  const row = (flow: string, name: string, planned: number, actual: number): CellValue[] => [
    month, "Total", flow, name, null, roundCents(planned), roundCents(actual), roundCents(actual - planned),
  ];
  return [
    row("Income", "Total income", summary.total_forecasted_income, summary.total_actual_income),
    row("Expenses", "Total expenses", summary.total_forecasted_expenses, summary.total_actual_expenses),
    row("", "Net", summary.net_forecasted, summary.net_actual),
  ];
}

function readingRow(reading: Reading): CellValue[] {
  return [
    reading.horizon.month,
    reading.horizon.kind === "forecast" ? "Plan" : "Actual",
    reading.subject,
    reading.measure / 100,
    reading.standard / 100,
    reading.gap,
    reading.streak,
    renderReading(reading),
  ];
}

function labelList(names: string[] | undefined): string | null {
  return names && names.length > 0 ? names.join(", ") : null;
}

function planRow(item: ForecastItem & { effective_rule_category_name?: string }, labels: AllLabelNames): CellValue[] {
  return [
    item.title?.trim() || null,
    item.notes?.trim() || null,
    item.category,
    item.effective_rule_category_name,
    item.amount,
    item.frequency,
    item.interval_months ?? null,
    item.target_month,
    item.end_month,
    accountTypeOf(item.account_type),
    item.forecast_type === "category" ? "Category total" : "Each charge",
    item.scenario_name,
    labelList(labels.forecasts.get(item.id)),
  ];
}

export class WorkbookExportService {
  constructor(private readonly deps: WorkbookExportDeps) {}

  /** Every year from the first transaction (or this year) to the last year the data or the plan names */
  async yearOptions(): Promise<number[]> {
    const [range, plan] = await Promise.all([
      this.deps.transactionRepository.getTransactionMonthRange(),
      this.deps.forecastService.getAllForecastItems(),
    ]);
    const current = Number(getCurrentMonth().slice(0, 4));
    const planYears = plan.flatMap((item) => [yearOf(item.target_month), yearOf(item.end_month)]);
    const years = [current, yearOf(range?.earliest), yearOf(range?.latest), ...planYears].filter(
      (year): year is number => year !== null && Number.isFinite(year),
    );
    const first = Math.min(...years);
    return Array.from({ length: Math.max(...years) - first + 1 }, (_, i) => first + i);
  }

  async buildWorkbook(year: number): Promise<WorkbookSheet[]> {
    const [plan, labels] = await Promise.all([
      this.deps.forecastService.getAllForecastItems(),
      this.deps.labelService.allLabelNames(),
    ]);
    const [planRows, monthRows, transactionRows, readingRows] = await Promise.all([
      this.planRows(plan, labels),
      this.monthRows(year),
      this.transactionRows(plan, labels),
      this.readingRows(year),
    ]);
    return [
      { name: "Plan", columns: PLAN_COLUMNS, rows: planRows },
      { name: "Months", columns: MONTH_COLUMNS, rows: monthRows },
      { name: "Transactions", columns: TRANSACTION_COLUMNS, rows: transactionRows },
      { name: "Readings", columns: READING_COLUMNS, rows: readingRows },
    ];
  }

  private async planRows(plan: ForecastItem[], labels: AllLabelNames): Promise<CellValue[][]> {
    const bucketed = await this.deps.budgetRuleService.labelBuckets(plan.map((item) => ({ ...item })));
    return bucketed.map((item) => planRow(item, labels));
  }

  private async monthRows(year: number): Promise<CellValue[][]> {
    const incomeNames = buildIncomeCategorySet(await this.deps.categoryService.getCategoryTree());
    const rows: CellValue[][] = [];
    for (const month of monthsOf(year)) {
      const reconciliation = await this.deps.reconciliationService.getMonthlyReconciliation(month);
      const amounts = categoryAmounts(reconciliation, incomeNames);
      const buckets = await this.deps.budgetRuleService.labelBuckets(
        amounts.map((row): { category: string; effective_rule_category_name?: string } => ({ category: row.category })),
      );
      amounts.forEach((row, i) => {
        if (row.planned === 0 && row.actual === 0) return;
        const bucket = row.flow === "Expenses" ? buckets[i].effective_rule_category_name : null;
        rows.push([month, "Category", row.flow, row.category, bucket, roundCents(row.planned), roundCents(row.actual), roundCents(row.actual - row.planned)]);
      });
      rows.push(...totalRows(month, reconciliation));
    }
    return rows;
  }

  private async transactionRows(plan: ForecastItem[], labels: AllLabelNames): Promise<CellValue[][]> {
    const [transactions, accounts] = await Promise.all([
      this.deps.transactionRepository.getExportRows(),
      this.deps.accountRepository.getAllAccounts(),
    ]);
    const accountNames = accountLabels(accounts);
    const planNames = new Map(plan.map((item) => [item.id, planItemLabel(item)]));
    const bucketed = await this.deps.budgetRuleService.labelBuckets(transactions);
    return bucketed.map((row: ExportTransactionRow) => [
      row.date,
      row.description,
      row.amount,
      row.category,
      row.effective_rule_category_name,
      row.account_id === null ? UNLINKED_ACCOUNT_LABEL : (accountNames.get(row.account_id) ?? UNLINKED_ACCOUNT_LABEL),
      row.account_type,
      row.forecast_id === null ? null : planNames.get(row.forecast_id),
      row.is_transfer ? "Yes" : null,
      labelList(labels.transactions.get(row.id)),
    ]);
  }

  private async readingRows(year: number): Promise<CellValue[][]> {
    const current = getCurrentMonth();
    const rows: CellValue[][] = [];
    for (const month of monthsOf(year)) {
      const readings = await this.deps.readingsService.monthReadings(month, month > current ? "forecast" : "actual");
      rows.push(...readings.map(readingRow));
    }
    return rows;
  }
}
