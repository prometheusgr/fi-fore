import { AccountImportStatus, AccountType, AccountWithStats } from "../models/Account";
import { AccountAttention, accountAttention } from "./accountAttention";
import { accountUpdate } from "./accountUpdate";
import type { AccountUpdate } from "../models/AccountUpdate";
import type { Bank } from "../models/Bank";
import { lastPulledAt } from "./accountStaleness";
import { daysSinceImport } from "./importFreshness";
import type { CashAccountSource } from "../models/CashStatusBreakdown";
import type { OwnedAsset, OwnedKind } from "../models/OwnedAsset";
import { roundMoney } from "./moneyUtils";

export interface AccountSummaryRow {
  id: number;
  name: string;
  balance: number;
  // Set only when a statement balance anchors `balance`.
  statementDate: string | null;
  lastTransactionDate: string | null;
  lastPulledAt: string | null;
  source: string | null;
  attention: AccountAttention | null;
  update: AccountUpdate;
}

export interface AccountSummaryOptions {
  banks?: Bank[];
  // The bank browser opens only in the desktop app.
  bankSite?: boolean;
  // Credit accounts the household marked as loans (#1892): their own line, out of Credit (#2469).
  loanIds?: Set<number>;
  // Homes, cars and other things, at the values the household entered (#2501).
  owned?: OwnedAsset[];
}

export type AccountSummaryGroupType = AccountType | "loan";

export interface AccountSummaryGroup {
  type: AccountSummaryGroupType;
  total: number;
  accounts: AccountSummaryRow[];
}

export interface OwnedSummaryRow {
  id: number;
  kind: OwnedKind;
  name: string;
  value: number;
  valueMonth: string;
}

export interface OwnedSummaryGroup {
  total: number;
  things: OwnedSummaryRow[];
}

/** What the household owns and owes, owe positive: the same sums as the Accounts page's answer */
export interface WorthSummary {
  own: number;
  owe: number;
  netWorth: number;
}

export interface AccountSummary {
  groups: AccountSummaryGroup[];
  /** Null when the household has entered nothing it owns */
  owned: OwnedSummaryGroup | null;
  /** Null when nothing is invested, owned or borrowed: the sidebar then shows spending alone (#2736) */
  worth: WorthSummary | null;
  hasAccounts: boolean;
}

// Spending first, then what builds or costs worth; the panel puts Owned between Investment and Loans (#2736).
export const SPENDING_GROUP_TYPES: readonly AccountSummaryGroupType[] = [AccountType.CASH, AccountType.CREDIT];
const SUMMARY_GROUP_ORDER: AccountSummaryGroupType[] = [...SPENDING_GROUP_TYPES, AccountType.INVESTMENT, "loan"];

// The basis behind Days "current cash": statement-anchored when there is a statement, else the transaction sum plus the bank's opening balance.
export function accountBalance(account: AccountWithStats): number {
  return account.calculated_balance ?? (account.total_balance ?? 0) + (account.bank_opening_balance ?? 0) + marketChange(account);
}

/** An investment account is worth what its bank reports: prices move it without a transaction (#2420). A cash or card gap stays the balance check's. */
export function marketChange(account: AccountWithStats): number {
  return tracksBankValue(account) ? (account.bank_gap ?? 0) : 0;
}

export function tracksBankValue(account: AccountWithStats): boolean {
  return account.account_type === AccountType.INVESTMENT && account.calculated_balance == null;
}

/** What anchors the balance accountBalance() reports: a statement first, then the bank's opening, else the entries alone. */
export function cashAccountSource(account: AccountWithStats): CashAccountSource {
  const statementDate = statementAnchorDate(account);
  if (statementDate) return { kind: "statement", date: statementDate };
  if (account.bank_opening_balance !== undefined && account.bank_balance_date) return { kind: "bank", date: account.bank_balance_date };
  return { kind: "entries" };
}

function statementAnchorDate(account: AccountWithStats): string | null {
  return account.calculated_balance != null ? (account.latest_statement_date ?? null) : null;
}

// A sync stamps after inserting its rows, so match by day: a sync on the shown day names the source.
function syncedOnDay(status: AccountImportStatus, pulledAt: string, today: Date): boolean {
  const syncedAt = status.last_synced_at;
  return syncedAt ? daysSinceImport(syncedAt, today) === daysSinceImport(pulledAt, today) : false;
}

interface RowContext {
  status: AccountImportStatus | undefined;
  loan: boolean;
  bank: Bank | null;
  bankSite: boolean;
  today: Date;
}

// A loan its statements keep needs no import to be current (#2469).
function freshnessStatus(account: AccountWithStats, status: AccountImportStatus | undefined, loan: boolean): AccountImportStatus | undefined {
  return loan && statementAnchorDate(account) ? undefined : status;
}

function summaryRow(account: AccountWithStats, { status, loan, bank, bankSite, today }: RowContext): AccountSummaryRow {
  const pulledAt = status ? lastPulledAt(status, today) : null;
  const source = status && pulledAt && syncedOnDay(status, pulledAt, today) ? status.source : null;
  const balance = accountBalance(account);
  const attention = accountAttention({ type: account.account_type, balance, status: freshnessStatus(account, status, loan) }, today);
  return {
    id: account.id,
    name: account.name,
    balance,
    statementDate: statementAnchorDate(account),
    lastTransactionDate: status?.last_transaction_date ?? null,
    lastPulledAt: pulledAt,
    source,
    attention,
    update: accountUpdate({
      provider: status?.source ?? null,
      reauth: attention?.reason === "reauth",
      bank,
      bankSite,
      importRoute: status?.import_route ?? null,
    }),
  };
}

export function buildAccountSummary(
  accounts: AccountWithStats[],
  statuses: AccountImportStatus[] = [],
  today: Date = new Date(),
  { banks = [], bankSite = false, loanIds = new Set<number>(), owned = [] }: AccountSummaryOptions = {},
): AccountSummary {
  const statusById = new Map(statuses.map((status) => [status.account_id, status]));
  const bankById = new Map(banks.map((bank) => [bank.id, bank]));
  const isLoan = (account: AccountWithStats) => account.account_type === AccountType.CREDIT && loanIds.has(account.id);
  const groupOf = (account: AccountWithStats): AccountSummaryGroupType => (isLoan(account) ? "loan" : account.account_type);
  const context = (account: AccountWithStats): RowContext => ({
    status: statusById.get(account.id),
    loan: isLoan(account),
    bank: account.bank_id ? (bankById.get(account.bank_id) ?? null) : null,
    bankSite,
    today,
  });
  const groups = SUMMARY_GROUP_ORDER.map((type) => {
    const rows = accounts
      .filter((account) => groupOf(account) === type)
      .map((account) => summaryRow(account, context(account)));
    return { type, total: rows.reduce((sum, row) => sum + row.balance, 0), accounts: rows };
  }).filter((group) => SPENDING_GROUP_TYPES.includes(group.type) || group.accounts.length > 0);
  const ownedGroup = buildOwnedGroup(owned);
  return { groups, owned: ownedGroup, worth: buildWorth(groups, ownedGroup), hasAccounts: accounts.length > 0 };
}

function buildOwnedGroup(owned: OwnedAsset[]): OwnedSummaryGroup | null {
  if (owned.length === 0) return null;
  const things = owned.map((asset) => ({ id: asset.id, kind: asset.kind, name: asset.name, value: asset.value, valueMonth: asset.value_month }));
  return { total: roundMoney(things.reduce((sum, thing) => sum + thing.value, 0)), things };
}

function buildWorth(groups: AccountSummaryGroup[], owned: OwnedSummaryGroup | null): WorthSummary | null {
  const hasWorth = owned !== null || groups.some((group) => !SPENDING_GROUP_TYPES.includes(group.type));
  if (!hasWorth) return null;
  const totalOf = (...types: AccountSummaryGroupType[]) => groups.filter((group) => types.includes(group.type)).reduce((sum, group) => sum + group.total, 0);
  const own = roundMoney(totalOf(AccountType.CASH, AccountType.INVESTMENT) + (owned?.total ?? 0));
  const owe = roundMoney(-totalOf(AccountType.CREDIT, "loan"));
  return { own, owe, netWorth: roundMoney(own - owe) };
}
