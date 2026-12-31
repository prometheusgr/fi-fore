import { AccountType, AccountWithStats, isClosed } from "../models/Account";
import {
  ACCOUNT_KINDS,
  ACCOUNT_KIND_LABELS,
  ACCOUNT_SHOWS,
  AccountCheck,
  AccountFact,
  AccountGroupData,
  AccountKind,
  AccountRowData,
  AccountShow,
  AccountTag,
  AccountsAnswer,
  AccountsAnswerFact,
  AccountsPageData,
  accountTransactionsUrl,
} from "../models/AccountsPage";
import type { BalanceCheck } from "../models/BankBalance";
import type { ProjectedCardPayment } from "../models/CardPaymentPattern";
import { effectiveMonthlyPayment, type LoanProjectionInput, type LoanSinceStatement } from "../models/Loan";
import type { HistoryRange } from "./TransactionService";
import { accountBalance } from "../utils/accountSummary";
import { addMonths, formatDateLocal, formatMonthDisplay, formatShortDate } from "../utils/dateUtils";
import { formatMoney } from "../utils/formatMoney";
import { roundMoney } from "../utils/moneyUtils";
import { amortize } from "./loanAmortization";
import type { OwnedAsset, OwnedRateDefaults } from "../models/OwnedAsset";
import { buildOwnedGroup, owedOn, ownedTotal } from "./ownedAssets";
import { loanSinceStatement } from "./loanSinceStatement";
import type { GrowthDefaults } from "../models/AccountGrowth";

// Longer than any household loan runs, so a loan the payment never clears says so instead of looping.
const MAX_PAYOFF_MONTHS = 50 * 12;
// A statement gap under a cent is rounding, not a gap.
const STATEMENT_GAP_TOLERANCE = 0.01;

export interface AccountsPageInput {
  accounts: AccountWithStats[];
  balanceChecks: Record<number, BalanceCheck>;
  historyRanges?: Record<number, HistoryRange>;
  nextCardPayments: ProjectedCardPayment[];
  loans: LoanProjectionInput[];
  /** The day each loan's planned payment last left cash, by plan item id (#2472) */
  loanPaidDates?: Record<number, string>;
  show: AccountShow;
  q: string;
  /** What the household owns, at the values it entered (#2501) */
  owned?: OwnedAsset[];
  /** The Savings interest and Investments growth settings, the rates accounts without their own grow at (#2580) */
  growthDefaults?: GrowthDefaults;
  /** The home, car and other value settings, the rates owned things without their own change at (#2611) */
  ownedRateDefaults?: OwnedRateDefaults;
  /** The household's YYYY-MM-DD */
  today: string;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function accountKindOf(account: AccountWithStats): AccountKind {
  if (account.account_type === AccountType.CREDIT) return account.loan ? "loans" : "cards";
  return account.account_type === AccountType.INVESTMENT ? "investment" : "cash";
}

// A date this year reads "Nov 30"; any other carries its year.
export function dayWords(date: string, today: string): string {
  return date.slice(0, 4) === today.slice(0, 4) ? formatShortDate(date) : formatDateLocal(date);
}

export function payoffMonth(loan: LoanProjectionInput, today: string): string | null {
  if (!loan.payment || loan.annualRate === null) return null;
  const run = amortize({ owed: -loan.balance, annualRate: loan.annualRate, monthlyPayment: effectiveMonthlyPayment(loan), months: MAX_PAYOFF_MONTHS });
  return run.paidOffAfterMonths === null ? null : addMonths(today.slice(0, 7), run.paidOffAfterMonths);
}

export function missingTermsWords(loan: LoanProjectionInput): string | null {
  const missing = [loan.annualRate === null ? "rate" : "", loan.payment ? "" : "payment"].filter(Boolean);
  return missing.length === 0 ? null : `Add its ${missing.join(" and ")} for a payoff date`;
}

function payoffWords(loan: LoanProjectionInput, today: string): string {
  const missing = missingTermsWords(loan);
  if (missing) return missing;
  const month = payoffMonth(loan, today);
  return month ? `Paid off around ${formatMonthDisplay(month)}` : "Not paid off at this payment";
}

export function paymentWords(payment: ProjectedCardPayment, today: string): string {
  const from = payment.sourceAccountName ? ` from ${payment.sourceAccountName}` : "";
  return `about ${formatMoney(payment.amount)} around ${dayWords(payment.date, today)}${from}`;
}

export function earliest(payments: ProjectedCardPayment[]): ProjectedCardPayment | undefined {
  return [...payments].sort((a, b) => a.date.localeCompare(b.date))[0];
}

function cardsNote(input: AccountsPageInput, cardIds: Set<number>): string {
  const next = earliest(input.nextCardPayments.filter((p) => cardIds.has(p.cardAccountId)));
  if (!next) return "No payment expected yet";
  const words = paymentWords(next, input.today);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The latest payoff among the loans, or what one of them lacks for a date.
function loansNote(loans: LoanProjectionInput[], today: string): string {
  if (loans.length === 0) return "";
  const lacking = loans.map(missingTermsWords).find(Boolean);
  if (lacking) return lacking;
  const months = loans.map((loan) => payoffMonth(loan, today));
  if (months.includes(null)) return "Not paid off at this payment";
  return `Paid off around ${formatMonthDisplay((months as string[]).sort().at(-1) as string)}`;
}

function sumOf(accounts: AccountWithStats[]): number {
  return roundMoney(accounts.reduce((sum, account) => sum + accountBalance(account), 0));
}

function buildAnswer(open: AccountWithStats[], input: AccountsPageInput): AccountsAnswer {
  const ofKind = (kind: AccountKind) => open.filter((account) => accountKindOf(account) === kind);
  const fact = (kind: AccountKind, note: string): AccountsAnswerFact => ({ kind, label: ACCOUNT_KIND_LABELS[kind], total: sumOf(ofKind(kind)), note });
  const loanIds = new Set(ofKind("loans").map((a) => a.id));
  const facts = [
    fact("cash", plural(ofKind("cash").length, "account", "accounts")),
    fact("investment", plural(ofKind("investment").length, "account", "accounts")),
    fact("cards", cardsNote(input, new Set(ofKind("cards").map((a) => a.id)))),
    fact("loans", loansNote(input.loans.filter((loan) => loanIds.has(loan.accountId)), input.today)),
  ];
  const money = roundMoney(facts[0].total + facts[1].total);
  const owe = roundMoney(-(facts[2].total + facts[3].total));
  const things = input.owned ?? [];
  const owned = ownedTotal(things);
  const own = roundMoney(money + owned);
  if (things.length > 0) facts.splice(2, 0, { kind: "owned", label: "Owned", total: owned, note: `${plural(things.length, "thing", "things")}, values you entered` });
  return { own, money, owned, owe, netWorth: roundMoney(own - owe), facts };
}

export function hasStatementGap(account: AccountWithStats): boolean {
  return Boolean(account.latest_statement_date) && Math.abs(account.balance_discrepancy ?? 0) > STATEMENT_GAP_TOLERANCE;
}

export function bankGapOf(check: BalanceCheck | undefined): boolean {
  return check?.status === "bank_lower" || check?.status === "bank_higher";
}

// A card's or loan's balance is negative when owed, so its gap reads in what is owed, as the balance check words it.
export function owedAtBank(check: BalanceCheck): boolean {
  return check.isCredit && check.bankBalance <= 0;
}

export function bankDirection(check: BalanceCheck): string {
  const higher = check.status === "bank_higher";
  if (owedAtBank(check)) return higher ? "less" : "more";
  return higher ? "more" : "less";
}

export function bankSays(check: BalanceCheck): string {
  return owedAtBank(check) ? `you owe ${formatMoney(-check.bankBalance)}` : formatMoney(check.bankBalance);
}

function bankTag(check: BalanceCheck): AccountTag | null {
  if (bankGapOf(check)) {
    return { text: `Bank says ${bankSays(check)} · ${formatMoney(check.difference)} ${bankDirection(check)}`, tone: "attention" };
  }
  if (check.status === "baseline") return { text: "Starting balance from the bank", tone: "info" };
  if (check.staleDays !== null) return { text: `Matched the bank ${plural(check.staleDays, "day", "days")} ago`, tone: "info" };
  return { text: "Matches the bank", tone: "good" };
}

export function loanSinceStatementOf(account: AccountWithStats, input: Pick<AccountsPageInput, "loans" | "balanceChecks" | "historyRanges" | "loanPaidDates" | "today">): LoanSinceStatement | null {
  if (!account.loan) return null;
  const loan = input.loans.find((l) => l.accountId === account.id);
  const paymentId = loan?.paymentForecastId;
  return loanSinceStatement({
    account,
    loan,
    hasBankBalance: input.balanceChecks[account.id] !== undefined,
    history: input.historyRanges?.[account.id],
    lastPaidDate: paymentId ? input.loanPaidDates?.[paymentId] : undefined,
    today: input.today,
  });
}

/** What a loan owes now, positive: the about figure after payments since its statement, else its balance (#2501) */
export function loanOwedNow(account: AccountWithStats, input: Pick<AccountsPageInput, "loans" | "balanceChecks" | "historyRanges" | "loanPaidDates" | "today">): number {
  if (hasStatementGap(account)) return owedOn(account);
  return loanSinceStatementOf(account, input)?.owed ?? owedOn(account);
}

function loanStatementTag(account: AccountWithStats, day: string, input: AccountsPageInput): AccountTag {
  const since = loanSinceStatementOf(account, input);
  if (!since) return { text: `From the ${day} statement`, tone: "info" };
  const last = since.paymentDates[since.paymentDates.length - 1];
  return { text: `${day} statement · about ${formatMoney(since.owed, { whole: true })} after ${dayWords(last, input.today)}`, tone: "info" };
}

function statementTag(account: AccountWithStats, input: AccountsPageInput): AccountTag | null {
  const date = account.latest_statement_date;
  if (!date) return null;
  const day = dayWords(date, input.today);
  if (hasStatementGap(account)) return { text: `Off by ${formatMoney(Math.abs(account.balance_discrepancy ?? 0))} vs the ${day} statement`, tone: "attention" };
  return account.loan ? loanStatementTag(account, day, input) : { text: `Matches the ${day} statement`, tone: "good" };
}

// A gap leads; the bank's word outranks the household's own statement.
function tagOf(account: AccountWithStats, check: BalanceCheck | undefined, input: AccountsPageInput): AccountTag | null {
  if (check && bankGapOf(check)) return bankTag(check);
  if (hasStatementGap(account)) return statementTag(account, input);
  return (check && bankTag(check)) ?? statementTag(account, input);
}

function checkOf(account: AccountWithStats, check: BalanceCheck | undefined): AccountCheck | null {
  if (bankGapOf(check)) return { kind: "transactions", href: accountTransactionsUrl(account.id) };
  return hasStatementGap(account) ? { kind: "statements" } : null;
}

function transactionsFact(account: AccountWithStats): AccountFact {
  const count = account.transaction_count ?? 0;
  if (count === 0) return { text: "No transactions yet", testId: `account-transactions-${account.id}` };
  return { text: plural(count, "transaction", "transactions"), href: accountTransactionsUrl(account.id), testId: `account-transactions-${account.id}` };
}

function statementGapFact(account: AccountWithStats): AccountFact {
  const stated = account.latest_statement_balance ?? 0;
  const expected = roundMoney(stated + (account.balance_discrepancy ?? 0));
  return { text: `Statement ${formatMoney(stated)} · the one before plus transactions since ${formatMoney(expected)}`, testId: `account-gap-${account.id}` };
}

// "Sep 2026 → today": a row this month means the account is current.
export function historyWords(range: HistoryRange, today: string): string {
  const latest = range.latest.slice(0, 7) >= today.slice(0, 7) ? "today" : formatMonthDisplay(range.latest.slice(0, 7));
  return `${formatMonthDisplay(range.earliest.slice(0, 7))} → ${latest}`;
}

function historyFact(account: AccountWithStats, input: AccountsPageInput): AccountFact | null {
  const range = input.historyRanges?.[account.id];
  if (!range) return null;
  return { text: historyWords(range, input.today), testId: `account-history-range-${account.id}` };
}

function cardFact(account: AccountWithStats, input: AccountsPageInput): AccountFact {
  const next = earliest(input.nextCardPayments.filter((p) => p.cardAccountId === account.id));
  const text = next ? `Next payment ${paymentWords(next, input.today)}` : "No payment expected yet";
  return { text, testId: `account-next-payment-${account.id}` };
}

function loanFact(account: AccountWithStats, input: AccountsPageInput): AccountFact | null {
  const loan = input.loans.find((l) => l.accountId === account.id);
  if (!loan) return null;
  const terms = [
    loan.annualRate === null ? "" : `${loan.annualRate}%`,
    loan.payment ? `${loan.payment.label} ${formatMoney(loan.payment.monthly)} a month` : "",
    payoffWords(loan, input.today).replace(/^Paid/, "paid"),
  ];
  return { text: terms.filter(Boolean).join(" · "), testId: `account-loan-${account.id}` };
}

function kindFact(account: AccountWithStats, input: AccountsPageInput): AccountFact | null {
  if (hasStatementGap(account)) return statementGapFact(account);
  const kind = accountKindOf(account);
  if (kind === "cards") return cardFact(account, input);
  if (kind === "loans") return loanFact(account, input);
  return historyFact(account, input);
}

function deleteBlocked(account: AccountWithStats): string | null {
  if ((account.transaction_count ?? 0) === 0) return null;
  return isClosed(account) ? "It has transactions, so its history stays." : "It has transactions. Close it instead.";
}

function editOf(account: AccountWithStats, loanToAsset: Map<number, number>): AccountRowData["edit"] {
  const edit: AccountRowData["edit"] = {
    id: account.id,
    name: account.name,
    account_type: account.account_type,
    auto_reconcile: account.auto_reconcile === true,
    default_category_id: account.default_category_id ?? null,
  };
  if (account.loan) edit.loan = { annual_rate: account.loan.annual_rate, payment_forecast_id: account.loan.payment_forecast_id, maturity_month: account.loan.maturity_month, term_years: account.loan.term_years, escrow_monthly: account.loan.escrow_monthly, pays_for_asset_id: loanToAsset.get(account.id) ?? null };
  return edit;
}

export function rowOf(account: AccountWithStats, input: AccountsPageInput, loanToAsset?: Map<number, number>): AccountRowData {
  const check = input.balanceChecks[account.id];
  const facts = [transactionsFact(account), kindFact(account, input)].filter((fact): fact is AccountFact => fact !== null);
  return {
    id: account.id,
    name: account.name,
    kind: accountKindOf(account),
    balance: accountBalance(account),
    tag: tagOf(account, check, input),
    facts,
    check: checkOf(account, check),
    transactionCount: account.transaction_count ?? 0,
    deleteBlocked: deleteBlocked(account),
    closedOn: account.closed_on ?? null,
    edit: editOf(account, loanToAsset ?? new Map()),
  };
}

function matches(row: AccountRowData, show: AccountShow): boolean {
  if (show === "all") return true;
  if (show === "closed") return row.closedOn !== null;
  if (row.closedOn !== null) return false;
  return show === "needs-look" ? row.check !== null : row.kind === show;
}

function countsOf(rows: AccountRowData[]): Record<AccountShow, number> {
  return Object.fromEntries(ACCOUNT_SHOWS.map((show) => [show, rows.filter((row) => matches(row, show)).length])) as Record<AccountShow, number>;
}

function groupsOf(rows: AccountRowData[]): AccountGroupData[] {
  return ACCOUNT_KINDS.map((kind) => {
    const kindRows = rows.filter((row) => row.kind === kind);
    return { kind, label: ACCOUNT_KIND_LABELS[kind], total: roundMoney(kindRows.reduce((sum, row) => sum + row.balance, 0)), rows: kindRows };
  }).filter((group) => group.rows.length > 0);
}

/** Accounts as the page shows them: the answer on every open account, the rows narrowed by Show and search */
function loanToAssetMap(owned: OwnedAsset[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const asset of owned) {
    if (asset.loan_account_id !== null) map.set(asset.loan_account_id, asset.id);
  }
  return map;
}

export function buildAccountsPage(input: AccountsPageInput): AccountsPageData {
  const open = input.accounts.filter((account) => !isClosed(account));
  const q = input.q.trim();
  const needle = q.toLowerCase();
  const assetMap = loanToAssetMap(input.owned ?? []);
  const rows = input.accounts.filter((account) => account.name.toLowerCase().includes(needle)).map((account) => rowOf(account, input, assetMap));
  const shown = rows.filter((row) => matches(row, input.show));
  const showClosed = input.show === "all" || input.show === "closed";
  return {
    show: input.show,
    q,
    today: input.today,
    answer: buildAnswer(open, input),
    counts: countsOf(rows),
    groups: groupsOf(shown.filter((row) => row.closedOn === null)),
    closed: showClosed ? rows.filter((row) => row.closedOn !== null) : [],
    hasAccounts: input.accounts.length > 0,
    owned: buildOwnedGroup(input.owned ?? [], input.accounts, input.today, (loan) => loanOwedNow(loan, input), input.ownedRateDefaults),
  };
}
