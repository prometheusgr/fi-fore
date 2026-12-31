// One past payment of a credit card: the day it landed and the account it came from, when fi-fore knows it.
export interface CardPayment {
  date: string;
  amount: number;
  sourceAccountId: number | null;
  sourceAccountName: string | null;
}

interface CardPaymentHabit {
  cardAccountId: number;
  cardName: string;
  sourceAccountId: number | null;
  sourceAccountName: string | null;
  paymentCount: number;
  lastPaymentDate: string;
}

export interface MonthlyDayCardPayment extends CardPaymentHabit {
  status: "monthly-day";
  paymentDay: number;
  earliestDay: number;
  latestDay: number;
}

export interface IntervalCardPayment extends CardPaymentHabit {
  status: "interval";
  intervalDays: number;
  nextPaymentDate: string;
}

export interface IrregularCardPayments extends CardPaymentHabit {
  status: "irregular";
}

// A habit whose payments stopped: the card was closed, or is now paid from an account fi-fore does not import (#1920).
export interface StaleCardPayments extends CardPaymentHabit {
  status: "stale";
}

export interface InsufficientCardPaymentHistory {
  status: "insufficient";
  cardAccountId: number;
  cardName: string;
  paymentCount: number;
}

// A balance paid in small steps from an account fi-fore does not import: shown on the card's page, never projected (#2730).
export interface SmallStepCardPayments {
  status: "small-steps";
  cardAccountId: number;
  cardName: string;
  paymentCount: number;
  monthlyAmount: number;
  lastPaymentDate: string;
}

// A habit the projection can put a date on (#1877).
export type InferredCardPayment = MonthlyDayCardPayment | IntervalCardPayment;

export type CardPaymentPattern = InferredCardPayment | IrregularCardPayments | StaleCardPayments | SmallStepCardPayments | InsufficientCardPaymentHistory;

// The statement a payment clears: the charges from the day after one close through the next (#1866).
export interface StatementCycle {
  closeDay: number;
  start: string;
  end: string;
  carried?: number;
}

// What a card's statement moves on one day: a charge adds, a refund (negative) takes off.
export interface CardActivity {
  date: string;
  amount: number;
}

// A pay-in-full card's inferred close day, the charges its cycles hold, the last cut-off its payments cleared and what they left of it.
export interface StatementBasis {
  closeDay: number;
  activity: CardActivity[];
  paidThrough: string;
  carried?: number;
}

// A card payment the cash projection takes on its inferred day, from its source account (#1865).
export interface ProjectedCardPayment {
  cardAccountId: number;
  cardName: string;
  sourceAccountId: number;
  sourceAccountName: string | null;
  month: string;
  date: string;
  amount: number;
  statementCycle?: StatementCycle;
  // The inferred day has passed and no payment was seen: still taken from cash, but worded as late (#1909).
  overdue?: true;
}

// An inferred card's payment that already left cash: the cash leg of the transfer, so the month's plan keeps it (#2260).
export interface PaidCardPayment {
  transactionId: number;
  cardAccountId: number;
  cardName: string;
  sourceAccountName: string;
  date: string;
  amount: number;
}

// What the projection needs per inferred card: what it owes now and its share of the credit plan.
export interface CardPaymentBasis {
  pattern: InferredCardPayment;
  owedSinceLastPayment: number;
  chargesThisMonth: number;
  planShare: number;
  statement?: StatementBasis;
  // Unpaired outflows of the source account since the last payment: a payment's cash leg may be in before its card credit (#2086).
  cashOutflows?: CardActivity[];
}

// Every card's name, so a plan item naming a card with no payment day is still read as that card's.
export interface CardRef {
  cardAccountId: number;
  cardName: string;
}

export interface CardPaymentBases {
  cardNames: string[];
  bases: CardPaymentBasis[];
  cards?: CardRef[];
}

// A month's plan items that pay a card, which the projection takes in place of its guess (#1925, #2471).
export interface PlannedCardPayment {
  cardAccountId: number;
  month: string;
  items: { id: number; amount: number }[];
}

// The note a card page's "Plan this payment" starts the plan item with, the card's name after it (#2471).
export const CARD_PAYMENT_PLAN_NOTES = "Credit Card Payment";
// Words that mark a cash plan item as the household's own card payment: the card page's note holds them, so do typed ones.
export const CARD_PAYMENT_PLAN_WORDS = "card payment";

