// What the household told fi-fore about a credit account that is a loan, not a card (#1892).
export interface LoanTerms {
  account_id: number;
  annual_rate: number | null;
  payment_forecast_id: number | null;
  /** YYYY-MM the loan started, with term_years the month it is paid off (#2695) */
  originated_month: string | null;
  term_years: number | null;
  /** YYYY-MM the loan is paid off, entered directly on loan setup (#2729) */
  maturity_month: string | null;
  /** Monthly escrow (taxes + insurance) not applied to principal or interest (#2750) */
  escrow_monthly: number | null;
}

// Whole years a loan made beside a home offers, longest first; 30 is the most common US mortgage term.
export const LOAN_TERM_YEARS_CHOICES = [30, 25, 20, 15] as const;
export const DEFAULT_LOAN_TERM_YEARS = 30;

// The type Accounts offers beside cash, credit and investment; it saves as a credit account with loan terms.
export const LOAN_ACCOUNT_CHOICE = "loan";

// A rate is a percent a year; at 100 or more it is a typo, not a loan.
export const MAX_LOAN_ANNUAL_RATE = 100;

export type LoanTermMissing = "rate" | "payment";

export interface LoanPayment {
  label: string;
  monthly: number;
}

export interface LoanProjectionInput {
  accountId: number;
  name: string;
  balance: number;
  annualRate: number | null;
  payment: LoanPayment | null;
  // The plan line that pays it, so Years keeps counting it until the payoff hands it back (#2465).
  paymentForecastId?: number | null;
  /** Monthly escrow subtracted from the payment before amortization (#2750) */
  escrowMonthly?: number | null;
}

// A loan's signed balance at each year end and the payment it no longer takes once paid off, by year index.
export interface LoanPath extends LoanProjectionInput {
  missing: LoanTermMissing[];
  yearEnd: number[];
  cashBack: number[];
  paidOffMonth: string | null;
  growing: boolean;
}

/** The monthly P&I portion: the payment minus escrow (#2750) */
export function effectiveMonthlyPayment(loan: LoanProjectionInput): number {
  if (!loan.payment) return 0;
  return loan.payment.monthly - (loan.escrowMonthly ?? 0);
}

/** What a loan owes after the planned payments since its latest statement, until a newer statement says otherwise (#2472) */
export interface LoanSinceStatement {
  statementDate: string;
  /** Signed, as the statement gives it */
  statementBalance: number;
  owed: number;
  interest: number;
  principal: number;
  payment: number;
  paymentDates: string[];
}
