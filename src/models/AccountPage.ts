/** An account's own page (#2470): what it holds or owes, whether to trust that, its statements and latest transactions */

import { ACCOUNTS_PATH, type AccountRowData } from "./AccountsPage";
import type { CardPaymentPattern, ProjectedCardPayment } from "./CardPaymentPattern";
import type { PaidForData } from "./OwnedAsset";

// A glance at the account; the rest is one click away in Transactions.
export const LATEST_TRANSACTIONS_SHOWN = 3;

export const ACCOUNT_STATEMENTS_ID = "account-statements";

export const ACCOUNT_LOAN_ID = "account-loan";

export function accountPageUrl(accountId: number): string {
  return `${ACCOUNTS_PATH}/${accountId}`;
}

export function accountStatementsUrl(accountId: number): string {
  return `${accountPageUrl(accountId)}#${ACCOUNT_STATEMENTS_ID}`;
}

/** Where Year's line about a loan's missing terms lands: the loan's payoff and its terms (#2472) */
export function accountLoanUrl(accountId: number): string {
  return `${accountPageUrl(accountId)}#${ACCOUNT_LOAN_ID}`;
}

/** What a loan owes at a year's end, positive; the first is this year */
export interface LoanPayoffYear {
  year: number;
  owed: number;
}

/** A loan's payoff, from the same path as Year › Cash (#2472) */
export interface AccountLoanSection {
  payoff: string;
  /** Empty when there is no payoff to draw */
  years: LoanPayoffYear[];
  /** The rate or planned payment is missing, so the button asks for them */
  termsMissing: boolean;
}

// A card's chart: three months back show its habit, two on show the payments planned (#2471).
export const CARD_CHART_PAST_MONTHS = 3;
export const CARD_CHART_PLAN_MONTHS = 2;

/** A card's activity in one month: spent is its charges, paid its credits */
export interface CardMonthActivity {
  month: string;
  spent: number;
  paid: number;
  charges: number;
}

/** What a card spent this month in one category, and the bucket that category counts toward */
export interface CardCategorySpend {
  name: string;
  amount: number;
  bucket: string | null;
}

/** A cash plan item that pays this card in a month, still to be paid */
export interface HandPlannedCardPayment {
  month: string;
  amount: number;
}

/** What a card's page reads beside the account's own figures (#2471) */
export interface AccountCardInput {
  months: CardMonthActivity[];
  categories: CardCategorySpend[];
  pattern: CardPaymentPattern | null;
  paymentsAhead: ProjectedCardPayment[];
  handPlanned: HandPlannedCardPayment[];
}

export interface CardChartMonth {
  month: string;
  label: string;
  spent: number;
  paid: number;
  /** Payments still to come: fi-fore's expected ones and those planned by hand */
  planned: number;
  isNow: boolean;
}

/** What Plan this payment opens the plan form with */
export interface CardPaymentPlanPreset {
  month: string;
  amount: number | null;
  notes: string;
  cardAccountId: number;
}

/** A card's page: what Credit View showed, for this card alone (#2471) */
export interface AccountCardSection {
  monthWords: string;
  spent: number;
  months: CardChartMonth[];
  categories: CardCategorySpend[];
  pattern: CardPaymentPattern | null;
  /** The payment the reading names; the habit's statement cycle describes it */
  next: ProjectedCardPayment | null;
  /** The payments after the next one */
  later: ProjectedCardPayment[];
  plan: CardPaymentPlanPreset;
}

/** A cash or investment account's growth rate, its own or its kind's default (#2580) */
export interface AccountGrowthSection {
  rate: number;
  isDefault: boolean;
  own: number | null;
  defaultRate: number;
  /** "4% a year, the default" or "0.1% a year" */
  words: string;
  /** Which default blank falls back to: "cash accounts" or "investment accounts" */
  kindWords: string;
}

export interface AccountPageFact {
  label: string;
  value: string;
  note: string;
  testId: string;
  /** A gap reads in --attention, with its words always there */
  tone?: "attention";
}

export interface AccountStatementRow {
  id: number;
  date: string;
  dateWords: string;
  balance: number;
  notes: string;
}

export interface AccountPageData {
  row: AccountRowData;
  kindLabel: string;
  /** What it holds or owes, then whether to trust the figure */
  reading: string;
  facts: AccountPageFact[];
  statements: AccountStatementRow[];
  /** "Sep 2026 → today"; null with no transactions */
  history: string | null;
  transactionsHref: string;
  /** An open loan's payoff; null on any other account */
  loan: AccountLoanSection | null;
  /** An open card's spending and payments; null on any other account */
  card: AccountCardSection | null;
  /** What an open loan paid for, with equity (#2501); empty on any other account */
  paidFor: PaidForData[];
  /** An open cash or investment account's growth rate; null on any other account */
  growth: AccountGrowthSection | null;
  /** The household's YYYY-MM-DD */
  today: string;
}
