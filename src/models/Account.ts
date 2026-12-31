import type { LoanTerms } from "./Loan";
import type { ImportRoute } from "./AccountUpdate";

export enum AccountType {
  CASH = "cash",
  CREDIT = "credit",
  INVESTMENT = "investment",
}

export const DEFAULT_ACCOUNT_TYPES: readonly AccountType[] = [
  AccountType.CASH,
  AccountType.CREDIT,
  AccountType.INVESTMENT,
];

export function isAccountType(value: string): value is AccountType {
  return (DEFAULT_ACCOUNT_TYPES as readonly string[]).includes(value);
}

export function coversEveryAccountType(accountTypes: readonly string[]): boolean {
  return DEFAULT_ACCOUNT_TYPES.every((type) => accountTypes.includes(type));
}

// Legacy rows without an account type count as cash.
export function accountTypeOf(value: string | null | undefined): AccountType {
  return (value || AccountType.CASH) as AccountType;
}

export function isClosed(account: Pick<Account, "closed_on">): boolean {
  return Boolean(account.closed_on);
}

/** Cumulative balance for one account type at the end of one month */
export interface MonthlyBalanceByType {
  month: string;
  account_type: AccountType;
  balance: number;
}

export interface Account {
  id: number;
  name: string;
  account_type: AccountType;
  bank_id?: number | null;
  // YYYY-MM-DD; from its month on the account leaves cash, projections and sync, its history kept (#1888).
  closed_on?: string | null;
  // % a year Year grows it at; null grows at its kind's default (#2580).
  growth_rate?: number | null;
  // Its transactions stay out of Needs Review (#2686).
  auto_reconcile?: boolean;
  // What an import files its uncategorized rows under once rules have run; null leaves them (#2686).
  default_category_id?: number | null;
  created_at?: string;
  updated_at?: string;
}

/** Edit's import settings; a field left out stays as it is (#2686) */
export interface AccountImportSettings {
  autoReconcile?: boolean;
  defaultCategoryId?: number | null;
}

export interface AccountImportStatus {
  account_id: number;
  account_name: string;
  account_type: AccountType;
  last_transaction_date: string | null;
  last_imported_date: string | null;
  last_synced_at?: string | null;
  // Live provider id (e.g. "simplefin"); null for accounts imported by hand.
  source: string | null;
  // The live connection's state, so a login needing a sign-in shows beside freshness (#740).
  sync_status?: string | null;
  last_error?: string | null;
  // A closed account is never behind: nothing is expected from it (#1888).
  closed_on?: string | null;
  // How the last CSV arrived; null before routes were recorded (#2397).
  import_route?: ImportRoute | null;
  // Loan balances are set by hand, so a loan never imported is not behind (#2754).
  is_loan?: boolean;
}

export interface AccountWithStats extends Account {
  transaction_count?: number;
  total_balance?: number;
  latest_statement_date?: string;
  latest_statement_balance?: number;
  calculated_balance?: number;
  // What the account held before its first imported transaction, from the bank's first balance; only used without a statement.
  bank_opening_balance?: number;
  // The day of the bank's latest balance for the account.
  bank_balance_date?: string;
  // The bank's latest balance, less pending, beyond what the opening and the rows through its day explain.
  bank_gap?: number;
  balance_discrepancy?: number;
  // A credit account the household marked as a loan, not a card (#1892).
  loan?: LoanTerms;
}

/** A name transactions store that no account has; creating the account links them (#1779). */
export interface UnlinkedAccountName {
  name: string;
  count: number;
}
