import { ImportedCategory } from "./Category";
import { CategorySource } from "./CategoryRule";
import type { BucketSource } from "./BudgetRule";

export interface Transaction {
  id: number;
  date: string;
  account: string;
  account_id?: number | null;
  description: string;
  amount: number;
  category: string;
  original_category?: string; // Original category from import, preserved when category is changed
  created_at?: string;
  account_type?: string; // Optional account type from accounts table
  account_default_rule_category_id?: number; // Default rule category ID from account
  rule_category_override_id?: number; // Override for budget rule category at transaction level
  effective_rule_category_name?: string; // Effective budget category name (e.g., "Needs", "Wants", "Savings")
  effective_rule_category_id?: number; // Effective budget category ID
  reviewed?: boolean; // Whether this unmatched transaction has been reviewed by the user
  reviewed_date?: string; // When the transaction was marked as reviewed
  external_id?: string | null; // The live source's transaction id; dedups re-pulls
  category_source?: CategorySource; // Who set category: the bank, a rule, or the user
  pre_rule_category?: string | null; // The category a rule replaced, restored by undo
  transfer_id?: number | null; // The transfer this transaction is a leg of, if any
  transfer_other_account?: string | null; // The account on the other side of that transfer
  transfer_auto_paired?: boolean; // Whether fi-fore paired that transfer on import
  history?: boolean; // Imported older than the account's earliest row, so it skips Needs Review (#1113)
  account_auto_reconcile?: boolean; // Its account skips Needs Review (#2686)
  notes?: string | null; // Free text on the charge, such as who was asked about it (#2689)
}

/** A filtered row as the Transactions page's Show chips and range line read it (#2429) */
export interface TransactionRangeRow {
  id: number;
  date: string;
  amount: number;
  category: string;
  transfer_id: number | null;
  rule_category_override_id?: number;
  account_default_rule_category_id?: number;
  effective_rule_category_id?: number;
  effective_rule_category_name?: string;
  effective_rule_category_color?: string;
  effective_rule_category_source?: BucketSource;
  effective_rule_category_assumed?: boolean;
}

export interface TransactionSummary {
  balance: number;
  recentTransactions: Transaction[];
}

export interface MonthlySummaryItem {
  month: string;
  category: string;
  count: number;
  total: number;
}

export interface CategoryStatisticsData {
  category: string;
  average_amount: number;
  std_deviation: number;
  coefficient_of_variation: number;
  transaction_count: number;
  month_count: number;
}

export interface ImportResult {
  success: boolean;
  message: string;
  count?: number;
  duplicatesFound?: number;
  invalidRecords?: number;
  skippedRecords?: number;
  /** Stored rows without an account that this import assigned instead of re-importing (#424). */
  assignedCount?: number;
  newCategories?: ImportedCategory[];
  /** Rows a category rule filed under its category instead of the bank's (#537). */
  categorizedByRules?: number;
  /** Rows still uncategorized after rules that their account's default category filed (#2686). */
  filedByAccountDefault?: number;
  /** New rows the Uncategorized filter lists once rules and category sync have run (#756). */
  uncategorized?: number;
  /** First and last day of the new rows; the link to the uncategorized ones spans this range (#756). */
  importedFrom?: string;
  importedTo?: string;
  /** New rows older than their account's earliest stored row; they skip Needs Review (#1113). */
  historyCount?: number;
  /** The file import's added rows as one batch, for Undo; absent when no row was added (#1114). */
  importBatchId?: number;
}

// A transaction as the workbook export reads it: its account by id and type only, never by name (#1302).
export interface ExportTransactionRow {
  id: number;
  date: string;
  description: string;
  amount: number;
  category: string;
  account_id: number | null;
  account_type: string | null;
  rule_category_override_id?: number;
  account_default_rule_category_id?: number;
  effective_rule_category_id?: number;
  effective_rule_category_name?: string;
  forecast_id: number | null;
  is_transfer: number;
}

export interface LandedRowsSummary {
  uncategorized: number;
  from: string | null;
  to: string | null;
}

export interface ValidationIssue {
  type: "error" | "warning";
  row: number;
  column: string;
  message: string;
  value?: string;
}

export interface PreviewTransaction extends Omit<Transaction, "id"> {
  row: number;
  issues: ValidationIssue[];
}

export type PreviewRowStatus = "invalid" | "new" | "assign" | "duplicate";

/** Marks a row that would claim a stored row without an account instead of importing (#424). */
export const BLANK_ACCOUNT_MATCH = "blank_account_match";

/** Import form values for those rows: give the stored row the account, or import a second copy. */
export const BLANK_ACCOUNTS_ASSIGN = "assign";
export const BLANK_ACCOUNTS_KEEP = "keep";

/** A stored account-less row and the account an import gives it. */
export interface AccountClaim {
  id: number;
  account: string;
}

export function previewRowStatus(t: Pick<PreviewTransaction, "issues">): PreviewRowStatus {
  const errors = t.issues?.filter((i) => i.type === "error") || [];
  if (errors.some((i) => i.column !== "database_duplicate")) return "invalid";
  if (errors.length > 0) return "duplicate";
  return t.issues?.some((i) => i.column === BLANK_ACCOUNT_MATCH) ? "assign" : "new";
}

/** What importing a preview's rows would change. */
export interface ImportPreviewSummary {
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
  /** Rows that assign a stored account-less row instead of importing. */
  assignCount: number;
  /** Accounts that receive new rows. */
  accounts: string[];
  /** Categories the import will create. */
  newCategories: string[];
  /** New rows that import as history (#1113). */
  historyCount: number;
  /** New rows that land with no category, rules applied: the check's Needs a category (#2473). */
  needsCategoryCount: number;
}

export interface PreviewResult {
  success: boolean;
  message?: string;
  transactions: PreviewTransaction[];
  columnMapping: {
    date: number;
    account: number;
    description: number;
    amount: number;
    category: number;
  };
  validation: {
    totalRows: number;
    validRows: number;
    duplicates: number;
    missingRequiredFields: number;
    invalidDates: number;
    invalidAmounts: number;
  };
  existingDuplicates: number;
  summary: ImportPreviewSummary;
}
