import { AccountWithStats, isClosed } from "../models/Account";
import { ACCOUNT_KIND_LABELS, AccountKind, accountTransactionsUrl } from "../models/AccountsPage";
import {
  CARD_CHART_PAST_MONTHS,
  CARD_CHART_PLAN_MONTHS,
  type AccountCardInput,
  type AccountCardSection,
  type AccountGrowthSection,
  type AccountLoanSection,
  type AccountPageData,
  type AccountPageFact,
  type AccountStatementRow,
  type CardChartMonth,
  type HandPlannedCardPayment,
} from "../models/AccountPage";
import { CARD_PAYMENT_PLAN_NOTES, type ProjectedCardPayment } from "../models/CardPaymentPattern";
import type { BalanceCheck } from "../models/BankBalance";
import type { StatementBalance } from "../models/StatementBalance";
import { effectiveMonthlyPayment, type LoanProjectionInput, type LoanSinceStatement } from "../models/Loan";
import { formatMoney } from "../utils/formatMoney";
import { addMonths, formatMonthDisplay } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { amortize, projectLoan } from "./loanAmortization";
import {
  type AccountsPageInput,
  accountKindOf,
  bankDirection,
  bankGapOf,
  bankSays,
  dayWords,
  earliest,
  hasStatementGap,
  historyWords,
  loanSinceStatementOf,
  missingTermsWords,
  owedAtBank,
  payoffMonth,
  paymentWords,
  plural,
  rowOf,
} from "./accountsPage";
import { buildPaidFor } from "./paidFor";
import { accountGrowthRate } from "../models/AccountGrowth";

export interface AccountPageInput extends Omit<AccountsPageInput, "show" | "q"> {
  accountId: number;
  statements: StatementBalance[];
  /** A card's spending and payments (#2471) */
  card?: AccountCardInput;
}

const whole = (amount: number) => formatMoney(amount, { whole: true });

const OWED_KINDS: ReadonlySet<AccountKind> = new Set(["cards", "loans"]);

function isOwed(account: AccountWithStats): boolean {
  return OWED_KINDS.has(accountKindOf(account));
}

function balanceWords(account: AccountWithStats, balance: number): string {
  const name = account.name;
  if (isOwed(account)) {
    if (balance < 0) return `You owe ${formatMoney(-balance)} on ${name}.`;
    return balance > 0 ? `${name} has ${formatMoney(balance)} in credit.` : `You owe nothing on ${name}.`;
  }
  return balance < 0 ? `${name} is overdrawn by ${formatMoney(-balance)}.` : `${name} holds ${formatMoney(balance)}.`;
}

function bankTrust(check: BalanceCheck): string {
  if (check.status === "baseline") return "It starts from the bank's balance.";
  if (check.staleDays !== null) return `It matched the bank ${plural(check.staleDays, "day", "days")} ago.`;
  return "That matches the bank.";
}

function statementTrust(account: AccountWithStats, today: string): string {
  const day = dayWords(account.latest_statement_date as string, today);
  return account.loan ? `That's from the ${day} statement.` : `That matches the ${day} statement.`;
}

// The same order as the row's tag: a gap leads, and the bank's word outranks the household's own statement.
function trustWords(account: AccountWithStats, check: BalanceCheck | undefined, today: string): string {
  if (check && bankGapOf(check)) {
    return `The bank says ${bankSays(check)}, ${formatMoney(check.difference)} ${bankDirection(check)}, so check the transactions behind it.`;
  }
  if (hasStatementGap(account)) {
    const day = dayWords(account.latest_statement_date as string, today);
    return `That's ${formatMoney(Math.abs(account.balance_discrepancy ?? 0))} off the ${day} statement, so check its statements.`;
  }
  if (check) return bankTrust(check);
  if (account.latest_statement_date) return statementTrust(account, today);
  return "No bank balance or statement backs it yet; add a statement to check it.";
}

function paymentsWords(since: LoanSinceStatement, today: string): string {
  const last = dayWords(since.paymentDates[since.paymentDates.length - 1], today);
  const count = since.paymentDates.length;
  if (count === 1) return `the ${last} payment of ${whole(since.payment)}`;
  return `${count} payments of ${whole(since.payment)}, the last on ${last}`;
}

// The statement is the last word until the next one; the planned payments since move it, as Year's path does.
function sinceStatementWords(since: LoanSinceStatement, today: string): string {
  const split = `${whole(since.interest)} interest, ${whole(since.principal)} off the loan`;
  const statement = `The ${dayWords(since.statementDate, today)} statement said ${formatMoney(-since.statementBalance)}.`;
  return `You owe about ${whole(since.owed)} after ${paymentsWords(since, today)} (${split}). ${statement}`;
}

// A gap leads the reading, so an estimate only speaks without one.
function sinceStatementOf(account: AccountWithStats, input: AccountPageInput): LoanSinceStatement | null {
  return isClosed(account) || hasStatementGap(account) ? null : loanSinceStatementOf(account, input);
}

function nextPaymentWords(next: ProjectedCardPayment | undefined, handPlanned: HandPlannedCardPayment | undefined, today: string): string {
  if (handPlanned) return `The next payment, ${formatMoney(handPlanned.amount)}, is the one you planned by hand for ${monthName(handPlanned.month)}.`;
  if (!next) return "No payment is expected yet.";
  const words = paymentWords(next, today);
  if (next.overdue) return `The payment of ${words.replace(" around ", " was expected around ")}; not seen yet.`;
  const [amount, rest] = words.split(/ (?=around )/);
  return `The next payment, ${amount}, comes ${rest}.`;
}

// What the card owes, then its next payment, said once here (#2471), then whether to trust the figure.
function cardReading(account: AccountWithStats, balance: number, check: BalanceCheck | undefined, input: AccountPageInput): string {
  const owed = balance < 0 ? `You owe ${formatMoney(-balance)}.` : balanceWords(account, balance);
  const payment = nextPaymentWords(nextPaymentOf(account, input), handPlannedFirst(account, input), input.today);
  return `${owed} ${payment} ${trustWords(account, check, input.today)}`;
}

function readingOf(account: AccountWithStats, balance: number, check: BalanceCheck | undefined, since: LoanSinceStatement | null, input: AccountPageInput): string {
  const { today } = input;
  if (isClosed(account)) {
    return `${account.name} closed ${dayWords(account.closed_on as string, today)}, so it's not in today's cash or net worth. Its balance was ${formatMoney(balance)}.`;
  }
  if (since) return sinceStatementWords(since, today);
  if (accountKindOf(account) === "cards") return cardReading(account, balance, check, input);
  return `${balanceWords(account, balance)} ${trustWords(account, check, today)}`;
}

function todayFact(account: AccountWithStats, balance: number, since: LoanSinceStatement | null, today: string): AccountPageFact {
  if (since) {
    const note = `${formatMoney(-since.statementBalance)} on the ${dayWords(since.statementDate, today)} statement`;
    return { label: "Owed today", value: `About ${whole(since.owed)}`, note, testId: "account-fact-today" };
  }
  const count = account.transaction_count ?? 0;
  return {
    label: isOwed(account) ? (balance > 0 ? "In credit today" : "Owed today") : "Holds today",
    value: formatMoney(isOwed(account) ? Math.abs(balance) : balance),
    note: count > 0 ? `from ${plural(count, "transaction", "transactions")}` : "No transactions yet",
    testId: "account-fact-today",
  };
}

function nextPaymentOf(account: AccountWithStats, input: AccountPageInput): ProjectedCardPayment | undefined {
  return earliest(input.nextCardPayments.filter((p) => p.cardAccountId === account.id));
}

// A plan item that pays the card before fi-fore's next guess is the next payment: the guess stands aside for it (#1925).
function handPlannedFirst(account: AccountWithStats, input: AccountPageInput): HandPlannedCardPayment | undefined {
  const next = nextPaymentOf(account, input);
  const planned = [...(input.card?.handPlanned ?? [])].sort((a, b) => a.month.localeCompare(b.month))[0];
  return planned && (!next || planned.month <= next.month) ? planned : undefined;
}

function monthName(month: string): string {
  return formatMonthDisplay(month, "name");
}

// The next payment is in the reading, so the card's own fact is what it spent this month.
function cardSpentFact(input: AccountPageInput): AccountPageFact {
  const thisMonth = input.today.slice(0, 7);
  const activity = input.card?.months.find((m) => m.month === thisMonth);
  const fact = { label: `Spent in ${monthName(thisMonth)}`, testId: "account-fact-kind" };
  if (!activity || activity.charges === 0) return { ...fact, value: formatMoney(0), note: "No charges yet" };
  return { ...fact, value: formatMoney(activity.spent), note: `so far, ${plural(activity.charges, "charge", "charges")}` };
}

function loanTermsWords(loan: LoanProjectionInput): string {
  const rate = loan.annualRate === null ? "" : `${loan.annualRate}%`;
  const payment = loan.payment ? `${loan.payment.label} ${formatMoney(loan.payment.monthly)} a month` : "";
  return [rate, payment].filter(Boolean).join(" · ");
}

function payoffYears(loan: LoanProjectionInput, payoff: string, today: string): AccountLoanSection["years"] {
  const thisYear = Number(today.slice(0, 4));
  const path = projectLoan(loan, Number(payoff.slice(0, 4)) - thisYear, today.slice(0, 7));
  return path.yearEnd.map((balance, i) => ({ year: thisYear + i, owed: balance === 0 ? 0 : -balance }));
}

function neverPaidOffWords(owed: number, annualRate: number, monthlyPayment: number): string {
  const month = amortize({ owed, annualRate, monthlyPayment, months: 1 });
  return month.growing ? "it isn't paid off: the payment is less than the interest." : "it isn't paid off at this payment.";
}

/** An open loan's payoff by year, from Year › Cash's own path (#2149) */
function loanSection(account: AccountWithStats, input: AccountPageInput): AccountLoanSection | null {
  const loan = account.loan && !isClosed(account) ? input.loans.find((l) => l.accountId === account.id) : undefined;
  if (!loan) return null;
  const missing = missingTermsWords(loan);
  if (missing || !loan.payment || loan.annualRate === null) return { payoff: `${missing}.`, years: [], termsMissing: true };
  if (loan.balance >= 0) return { payoff: "Nothing is owed on it.", years: [], termsMissing: false };
  const piPayment = effectiveMonthlyPayment(loan);
  const escrowNote = loan.escrowMonthly ? ` (${whole(loan.payment.monthly)} less ${whole(loan.escrowMonthly)} escrow)` : "";
  const terms = `At ${loan.annualRate}% and ${whole(piPayment)} a month${escrowNote}`;
  const payoff = payoffMonth(loan, input.today);
  if (!payoff) return { payoff: `${terms} ${neverPaidOffWords(-loan.balance, loan.annualRate, piPayment)}`, years: [], termsMissing: false };
  return { payoff: `${terms} it's paid off around ${formatMonthDisplay(payoff)}.`, years: payoffYears(loan, payoff, input.today), termsMissing: false };
}

function loanPayoffFact(account: AccountWithStats, input: AccountPageInput): AccountPageFact {
  const fact = { label: "Paid off", testId: "account-fact-kind" };
  const loan = input.loans.find((l) => l.accountId === account.id);
  if (!loan) return { ...fact, value: "Not yet", note: "Add its rate and payment for a payoff date" };
  const missing = missingTermsWords(loan);
  if (missing) return { ...fact, value: "Not yet", note: missing };
  if (loan.balance >= 0) return { ...fact, value: "Nothing owed", note: loanTermsWords(loan) };
  const month = payoffMonth(loan, input.today);
  return { ...fact, value: month ? formatMonthDisplay(month) : "Not at this payment", note: loanTermsWords(loan) };
}

function latestTransactionFact(account: AccountWithStats, input: AccountPageInput): AccountPageFact {
  const range = input.historyRanges?.[account.id];
  return { label: "Latest transaction", value: range ? dayWords(range.latest, input.today) : "None yet", note: "", testId: "account-fact-kind" };
}

function kindFact(account: AccountWithStats, input: AccountPageInput): AccountPageFact {
  const kind = accountKindOf(account);
  if (kind === "cards") return cardSpentFact(input);
  if (kind === "loans") return loanPayoffFact(account, input);
  return latestTransactionFact(account, input);
}

function bankNote(check: BalanceCheck, today: string): Pick<AccountPageFact, "note" | "tone"> {
  if (bankGapOf(check)) {
    const owed = owedAtBank(check) ? " owed" : "";
    return { note: `${formatMoney(check.difference)} ${bankDirection(check)}${owed} than here`, tone: "attention" };
  }
  if (check.status === "baseline") return { note: `Starting balance, as of ${dayWords(check.balanceDate, today)}` };
  if (check.staleDays !== null) return { note: `Matched ${plural(check.staleDays, "day", "days")} ago` };
  return { note: `Matches, as of ${dayWords(check.balanceDate, today)}` };
}

function bankFact(check: BalanceCheck | undefined, today: string): AccountPageFact {
  const fact = { label: "Bank", testId: "account-fact-bank" };
  if (!check) return { ...fact, value: "None", note: "No balance from a bank yet" };
  const value = owedAtBank(check) ? `${formatMoney(-check.bankBalance)} owed` : formatMoney(check.bankBalance);
  return { ...fact, value, ...bankNote(check, today) };
}

function statedWords(account: AccountWithStats, amount: number): string {
  if (!isOwed(account)) return formatMoney(amount);
  return amount > 0 ? `${formatMoney(amount)} in credit` : `${formatMoney(-amount)} owed`;
}

function statementFact(account: AccountWithStats, today: string): AccountPageFact {
  const fact = { label: "Latest statement", testId: "account-fact-statement" };
  const date = account.latest_statement_date;
  if (!date) return { ...fact, value: "None yet", note: "Add one to check the balance" };
  const stated = account.latest_statement_balance ?? 0;
  const day = dayWords(date, today);
  if (!hasStatementGap(account)) return { ...fact, value: statedWords(account, stated), note: account.loan ? day : `${day} · matches` };
  const gap = account.balance_discrepancy ?? 0;
  const expected = roundMoney(stated + gap);
  return {
    ...fact,
    value: statedWords(account, stated),
    note: `${day} · the one before plus transactions since: ${statedWords(account, expected)} · off by ${formatMoney(Math.abs(gap))}`,
    tone: "attention",
  };
}

function statementRows(statements: StatementBalance[], today: string): AccountStatementRow[] {
  return [...statements]
    .sort((a, b) => b.statement_date.localeCompare(a.statement_date))
    .map((s) => ({ id: s.id, date: s.statement_date, dateWords: dayWords(s.statement_date, today), balance: s.balance, notes: s.notes ?? "" }));
}

function chartMonth(month: string, card: AccountCardInput, handPlanned: HandPlannedCardPayment[], thisMonth: string): CardChartMonth {
  const activity = card.months.find((m) => m.month === month);
  const expected = card.paymentsAhead.filter((p) => p.month === month).reduce((sum, p) => sum + p.amount, 0);
  const byHand = handPlanned.filter((p) => p.month === month).reduce((sum, p) => sum + p.amount, 0);
  return {
    month,
    label: formatMonthDisplay(month, "name").slice(0, 3),
    spent: activity?.spent ?? 0,
    paid: activity?.paid ?? 0,
    planned: roundMoney(expected + byHand),
    isNow: month === thisMonth,
  };
}

function cardChartMonths(card: AccountCardInput, thisMonth: string): CardChartMonth[] {
  const first = addMonths(thisMonth, -CARD_CHART_PAST_MONTHS);
  const count = CARD_CHART_PAST_MONTHS + 1 + CARD_CHART_PLAN_MONTHS;
  return Array.from({ length: count }, (_, i) => chartMonth(addMonths(first, i), card, card.handPlanned, thisMonth));
}

/** An open card's spending and payments, Credit View's content for this card alone (#2471) */
function cardSection(account: AccountWithStats, input: AccountPageInput): AccountCardSection | null {
  const { card } = input;
  if (!card || isClosed(account) || accountKindOf(account) !== "cards") return null;
  const thisMonth = input.today.slice(0, 7);
  const guess = nextPaymentOf(account, input) ?? null;
  const next = handPlannedFirst(account, input) ? null : guess;
  return {
    monthWords: monthName(thisMonth),
    spent: card.months.find((m) => m.month === thisMonth)?.spent ?? 0,
    months: cardChartMonths(card, thisMonth),
    categories: [...card.categories].sort((a, b) => b.amount - a.amount),
    pattern: card.pattern,
    next,
    later: card.paymentsAhead.filter((p) => !next || p.date > next.date),
    plan: { month: guess?.month ?? addMonths(thisMonth, 1), amount: guess?.amount ?? null, notes: `${CARD_PAYMENT_PLAN_NOTES}, ${account.name}`, cardAccountId: account.id },
  };
}

const ratePercent = (rate: number) => `${Number(rate.toFixed(2))}%`;

/** An open cash or investment account's rate, its own or its kind's default, said as a fact (#2580) */
function growthSection(account: AccountWithStats, input: AccountPageInput): AccountGrowthSection | null {
  if (!input.growthDefaults || isClosed(account)) return null;
  const growth = accountGrowthRate(account, input.growthDefaults);
  if (!growth) return null;
  const kind = accountKindOf(account) === "investment" ? "investment" : "cash";
  const defaultRate = input.growthDefaults[kind];
  return {
    ...growth,
    own: growth.isDefault ? null : growth.rate,
    defaultRate,
    words: `${ratePercent(growth.rate)} a year${growth.isDefault ? ", the default" : ""}`,
    kindWords: `${kind} accounts`,
  };
}

/** One account as its page shows it; null when the household has no such account */
export function buildAccountPage(input: AccountPageInput): AccountPageData | null {
  const account = input.accounts.find((a) => a.id === input.accountId);
  if (!account) return null;
  const row = rowOf(account, { ...input, show: "all", q: "" });
  const check = input.balanceChecks[account.id];
  const since = sinceStatementOf(account, input);
  const range = input.historyRanges?.[account.id];
  return {
    row,
    kindLabel: ACCOUNT_KIND_LABELS[row.kind],
    reading: readingOf(account, row.balance, check, since, input),
    facts: [todayFact(account, row.balance, since, input.today), kindFact(account, input), bankFact(check, input.today), statementFact(account, input.today)],
    statements: statementRows(input.statements, input.today),
    history: range ? historyWords(range, input.today) : null,
    transactionsHref: accountTransactionsUrl(account.id),
    loan: loanSection(account, input),
    card: cardSection(account, input),
    paidFor: buildPaidFor(account, input.owned ?? [], input),
    growth: growthSection(account, input),
    today: input.today,
  };
}
