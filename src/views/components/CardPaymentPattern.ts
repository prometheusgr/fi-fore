import type { CardPaymentPattern, ProjectedCardPayment } from "../../models/CardPaymentPattern";
import { escapeHtml, formatMoney } from "../BaseView";
import { formatDateLocal, formatShortDate, getCurrentMonth } from "../../utils/dateUtils";

export function ordinalDay(day: number): string {
  const teen = day % 100 >= 11 && day % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th";
  return `${day}${suffix}`;
}

function sourceAndCount(pattern: { sourceAccountName: string | null; paymentCount: number }, between = ""): string {
  const from = pattern.sourceAccountName ? ` from ${pattern.sourceAccountName}` : "";
  return `${from}${between} (from ${pattern.paymentCount} payments)`;
}

// "Usually paid around the 25th (24th to 26th) from Checking (from 6 payments)", every N days, or no guess.
export function describeCardPaymentPattern(pattern: CardPaymentPattern): string {
  if (pattern.status === "insufficient") return "Not enough payment history yet";
  if (pattern.status === "stale") return `No payment since ${formatShortDate(pattern.lastPaymentDate)}`;
  if (pattern.status === "small-steps") {
    return `Paid in small steps, about ${formatMoney(pattern.monthlyAmount)} a month, last on ${formatShortDate(pattern.lastPaymentDate)} (from ${pattern.paymentCount} payments)`;
  }
  if (pattern.status === "irregular") return `No steady payment day (from ${pattern.paymentCount} payments)`;
  if (pattern.status === "interval") {
    return `Usually paid every ${pattern.intervalDays} days${sourceAndCount(pattern, `, next around ${formatShortDate(pattern.nextPaymentDate)}`)}`;
  }
  const when =
    pattern.earliestDay === pattern.latestDay
      ? `on the ${ordinalDay(pattern.paymentDay)}`
      : `around the ${ordinalDay(pattern.paymentDay)} (${ordinalDay(pattern.earliestDay)} to ${ordinalDay(pattern.latestDay)})`;
  return `Usually paid ${when}${sourceAndCount(pattern)}`;
}

export function renderCardPaymentPattern(pattern: CardPaymentPattern | undefined): string {
  if (!pattern) return "";
  return `<div class="card-payment-pattern text-muted" data-testid="card-payment-pattern-${pattern.cardAccountId}">${escapeHtml(
    describeCardPaymentPattern(pattern),
  )}</div>`;
}

// "Statement closes around the 2nd; the next payment covers Oct 3 to Nov 2" (#1866); its amount is the reading's to say (#2471).
export function describeStatementCycle(pattern: CardPaymentPattern, payment: ProjectedCardPayment | undefined): string {
  if (pattern.status !== "monthly-day" || !payment) return "";
  const cycle = payment.statementCycle;
  if (!cycle) return "Statement close day not known yet, so the next payment is estimated from the balance and the card plan";
  const thisYear = getCurrentMonth().slice(0, 4);
  const day = [cycle.start, cycle.end].some((date) => !date.startsWith(thisYear)) ? formatDateLocal : formatShortDate;
  const left = cycle.carried ? ` and ${formatMoney(cycle.carried)} left from the statement before` : "";
  return `Statement closes around the ${ordinalDay(cycle.closeDay)}; the next payment covers ${day(cycle.start)} to ${day(cycle.end)}${left}`;
}

export function renderStatementCycle(pattern: CardPaymentPattern, payment: ProjectedCardPayment | undefined): string {
  const words = describeStatementCycle(pattern, payment);
  if (!words) return "";
  return `<div class="card-payment-pattern text-muted" data-testid="card-statement-${pattern.cardAccountId}">${escapeHtml(words)}</div>`;
}

export function getCardPaymentPatternStyles(): string {
  return `
      .card-payment-pattern { font-size: var(--text-sm); margin-top: var(--space-1); }`;
}
