import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink } from "./MonthLensBar";
import { formatMonthDisplay } from "../../utils/dateUtils";
import type { DecadeProjection } from "../../models/ProjectionSettings";
import type { LoanPath, LoanTermMissing } from "../../models/Loan";
import { accountLoanUrl } from "../../models/AccountPage";

const MISSING_WORDS: Record<LoanTermMissing, string> = { rate: "interest rate", payment: "planned payment" };

const dollars = (amount: number) => formatMoney(Math.abs(amount), { whole: true });

function rateText(rate: number): string {
  return `${Number(rate.toFixed(3))}%`;
}

function describeCards(balance: number): string {
  const held = balance > 0 ? `${dollars(balance)} in credit` : dollars(balance);
  return `Cards: paid in full each month; balance held at ${held}.`;
}

function missingLine(loan: LoanPath, name: string): string {
  const what = loan.missing.map((term) => MISSING_WORDS[term]).join(" and ");
  const page = htmxLink(accountLoanUrl(loan.accountId), 'data-testid="years-loan-accounts"', "its account page");
  return `${name}: held at ${dollars(loan.balance)} owed. Add its ${what} on ${page} to project it.`;
}

function outcomeOf(loan: LoanPath, lastYear: number): string {
  if (loan.paidOffMonth) return `paid off by ${formatMonthDisplay(loan.paidOffMonth)}.`;
  return `${dollars(loan.yearEnd[loan.yearEnd.length - 1])} owed at the end of ${lastYear}.`;
}

export function describeLoan(loan: LoanPath, lastYear: number): string {
  const name = escapeHtml(loan.name);
  if (loan.balance >= 0) return `${name}: nothing owed.`;
  if (loan.missing.length > 0 || !loan.payment || loan.annualRate === null) return missingLine(loan, name);
  const terms = `paid by ${escapeHtml(loan.payment.label)} at ${dollars(loan.payment.monthly)} a month and ${rateText(loan.annualRate)} a year`;
  const growing = loan.growing ? " The payment is less than the interest, so what is owed grows." : "";
  return `${name}: ${dollars(loan.balance)} owed, ${terms}; ${outcomeOf(loan, lastYear)}${growing}`;
}

/** What Years assumes for cards, and how each loan the household marked moves (#1892) */
export function renderYearsDebt(projection: Pick<DecadeProjection, "years" | "cardBalance" | "loans">): string {
  const lastYear = projection.years[projection.years.length - 1];
  const loans = projection.loans
    .map((loan) => `<p class="years-basis" data-testid="years-loan">${describeLoan(loan, lastYear)}</p>`)
    .join("");
  return `<p class="years-basis" data-testid="years-card-assumption">${describeCards(projection.cardBalance)}</p>${loans}`;
}
