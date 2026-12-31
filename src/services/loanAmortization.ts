import { roundMoney } from "../utils/moneyUtils";
import { addMonths } from "../utils/dateUtils";
import { effectiveMonthlyPayment, type LoanProjectionInput, type LoanPath, type LoanTermMissing } from "../models/Loan";

const MONTHS_PER_YEAR = 12;

export interface AmortizeInput {
  owed: number;
  annualRate: number;
  monthlyPayment: number;
  months: number;
}

export interface AmortizeResult {
  owed: number;
  interest: number;
  paid: number;
  paidOffAfterMonths: number | null;
  growing: boolean;
}

// Lenders charge a month's interest on what is owed, in cents, before the payment comes off.
export function amortize({ owed: start, annualRate, monthlyPayment, months }: AmortizeInput): AmortizeResult {
  const result: AmortizeResult = { owed: start, interest: 0, paid: 0, paidOffAfterMonths: null, growing: false };
  if (start <= 0) return result;
  const monthlyRate = annualRate / 100 / MONTHS_PER_YEAR;
  result.growing = monthlyPayment <= roundMoney(start * monthlyRate) && monthlyRate > 0;
  for (let month = 1; month <= months && result.owed > 0; month++) {
    const interest = roundMoney(result.owed * monthlyRate);
    const payment = Math.min(monthlyPayment, roundMoney(result.owed + interest));
    result.interest = roundMoney(result.interest + interest);
    result.paid = roundMoney(result.paid + payment);
    result.owed = roundMoney(result.owed + interest - payment);
    if (result.owed <= 0) result.paidOffAfterMonths = month;
  }
  return result;
}

export interface LoanMonth {
  principal: number;
  // The part of the planned payment a paid-off loan no longer takes: it stays in cash, as Years' cashBack.
  kept: number;
}

/** What each of the next `months` payments takes off what the loan owes, by the same rule as Years (#2149) */
export function loanMonths(loan: LoanProjectionInput, months: number): LoanMonth[] {
  const steps: LoanMonth[] = [];
  let owed = -loan.balance;
  for (let month = 0; month < months; month++) {
    if (!loan.payment || loan.annualRate === null) {
      steps.push({ principal: 0, kept: 0 });
      continue;
    }
    const piPayment = effectiveMonthlyPayment(loan);
    const step = amortize({ owed, annualRate: loan.annualRate, monthlyPayment: piPayment, months: 1 });
    steps.push({ principal: roundMoney(owed - step.owed), kept: roundMoney(piPayment - step.paid) });
    owed = step.owed;
  }
  return steps;
}

function missingTerms(loan: LoanProjectionInput): LoanTermMissing[] {
  const missing: LoanTermMissing[] = [];
  if (loan.annualRate === null) missing.push("rate");
  if (!loan.payment) missing.push("payment");
  return missing;
}

function heldPath(loan: LoanProjectionInput, yearsAhead: number, missing: LoanTermMissing[]): LoanPath {
  const years = yearsAhead + 1;
  return {
    ...loan,
    missing,
    yearEnd: Array(years).fill(loan.balance),
    cashBack: Array(years).fill(0),
    paidOffMonth: null,
    growing: false,
  };
}

// Year 0 runs the months after the current one; the monthly forecast already holds this year's cash, so nothing returns to it.
export function projectLoan(loan: LoanProjectionInput, yearsAhead: number, currentMonth: string): LoanPath {
  const missing = missingTerms(loan);
  if (missing.length > 0 || !loan.payment || loan.annualRate === null) return heldPath(loan, yearsAhead, missing);
  const monthlyPayment = effectiveMonthlyPayment(loan);
  const path = heldPath(loan, yearsAhead, missing);
  const currentYear = Number(currentMonth.slice(0, 4));
  let owed = -loan.balance;
  for (let i = 0; i <= yearsAhead; i++) {
    const months = i === 0 ? MONTHS_PER_YEAR - Number(currentMonth.slice(5, 7)) : MONTHS_PER_YEAR;
    const step = amortize({ owed, annualRate: loan.annualRate, monthlyPayment, months });
    if (step.paidOffAfterMonths !== null) {
      path.paidOffMonth = i === 0 ? addMonths(currentMonth, step.paidOffAfterMonths) : addMonths(`${currentYear + i - 1}-12`, step.paidOffAfterMonths);
    }
    path.growing ||= step.growing;
    owed = step.owed;
    path.yearEnd[i] = owed === 0 ? 0 : -owed;
    path.cashBack[i] = i === 0 ? 0 : roundMoney(monthlyPayment * months - step.paid);
  }
  return path;
}
