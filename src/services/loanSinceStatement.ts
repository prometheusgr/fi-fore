import type { AccountWithStats } from "../models/Account";
import { effectiveMonthlyPayment, type LoanProjectionInput, type LoanSinceStatement } from "../models/Loan";
import type { HistoryRange } from "./TransactionService";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { planItemDueDate } from "../utils/overduePlanItems";
import { amortize } from "./loanAmortization";

export interface LoanSinceStatementInput {
  account: AccountWithStats;
  loan: LoanProjectionInput | undefined;
  /** The loan's balance as a bank reports it; its word outranks an estimate */
  hasBankBalance: boolean;
  history: HistoryRange | undefined;
  /** The day the planned payment last left cash, which sets its day each month */
  lastPaidDate: string | undefined;
  today: string;
}

// Each month's payment day after the statement, through today.
function paymentDates(statementDate: string, today: string, lastPaidDate: string): string[] {
  const dates: string[] = [];
  for (let month = statementDate.slice(0, 7); month <= today.slice(0, 7); month = addMonths(month, 1)) {
    const date = planItemDueDate(month, lastPaidDate) as string;
    if (date > statementDate && date <= today) dates.push(date);
  }
  return dates;
}

// The loan's own rows since the statement already move its balance, so the plan only speaks when there are none.
function movedSinceStatement(history: HistoryRange | undefined, statementDate: string): boolean {
  return history !== undefined && history.latest > statementDate;
}

/** What a loan owes after the planned payments since its latest statement, by Years' rule (#2149); null until a newer figure or a known payment day */
export function loanSinceStatement({ account, loan, hasBankBalance, history, lastPaidDate, today }: LoanSinceStatementInput): LoanSinceStatement | null {
  const statementDate = account.latest_statement_date;
  if (!statementDate || !loan?.payment || loan.annualRate === null || hasBankBalance || !lastPaidDate) return null;
  if (movedSinceStatement(history, statementDate)) return null;
  const dates = paymentDates(statementDate, today, lastPaidDate);
  const statementBalance = account.latest_statement_balance ?? 0;
  if (dates.length === 0 || statementBalance >= 0) return null;
  // A whole month's interest per payment, as Year charges it, whatever the days since the statement.
  const piPayment = effectiveMonthlyPayment(loan);
  const run = amortize({ owed: -statementBalance, annualRate: loan.annualRate, monthlyPayment: piPayment, months: dates.length });
  return {
    statementDate,
    statementBalance,
    owed: run.owed,
    interest: run.interest,
    principal: roundMoney(-statementBalance - run.owed),
    payment: loan.payment.monthly,
    paymentDates: dates,
  };
}
