import { AccountType, accountTypeOf } from "../models/Account";
import {
  CARD_PAYMENT_PLAN_NOTES,
  CARD_PAYMENT_PLAN_WORDS,
  CardPaymentBasis,
  CardRef,
  InferredCardPayment,
  ProjectedCardPayment,
  StatementBasis,
  StatementCycle,
} from "../models/CardPaymentPattern";
import { ForecastItem } from "../models/Forecast";
import { addMonths, getMonthEndDate, getMonthStartDate, monthsBetween } from "../utils/dateUtils";
import { dateOfDayNumber, dayNumber, paymentDatesIn } from "./cardPaymentDates";
import { activityBetween, statementCycleCleared } from "./statementCycles";

export { paymentDateIn, paymentDatesIn } from "./cardPaymentDates";

// A weekend shift lands a payment a day or two before its inferred day.
const PAID_EARLY_DAYS = 2;
// The expected amount moves with charges made and plan spread since the cut-off, so a debit within a quarter of it is the payment.
const PAID_AMOUNT_TOLERANCE_SHARE = 0.25;

function cents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function namesWord(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text);
}

// A cash outflow saved for a card covers that card alone (#1908), a chosen None no card (#2731); an older one that says "card payment" is read by its words.
export function coversCardPayment(item: ForecastItem, card: CardRef, cardNames: string[]): boolean {
  if (accountTypeOf(item.account_type) !== AccountType.CASH || item.amount >= 0) return false;
  if (item.card_account_id != null) return item.card_account_id === card.cardAccountId;
  if (item.card_chosen) return false;
  return wordsCoverCard(item, card.cardName, cardNames);
}

function withoutPaymentWords(text: string): string {
  return text.split(CARD_PAYMENT_PLAN_NOTES.toLowerCase()).join(" ").split(CARD_PAYMENT_PLAN_WORDS).join(" ");
}

// A category that is not itself the payment's wording ("Bills") is only a label; the notes always carry the household's own words.
function wordsLeft(item: ForecastItem): string {
  const category = item.category.toLowerCase();
  const notes = (item.notes ?? "").toLowerCase();
  return `${category.includes(CARD_PAYMENT_PLAN_WORDS) ? withoutPaymentWords(category) : ""} ${withoutPaymentWords(notes)}`;
}

// Naming a card ties it to that card (the longest name it gives); words left that name no card pay none (#2753); nothing left covers them all.
function wordsCoverCard(item: ForecastItem, cardName: string, cardNames: string[]): boolean {
  const text = `${item.category} ${item.notes ?? ""}`.toLowerCase();
  if (!text.includes(CARD_PAYMENT_PLAN_WORDS)) return false;
  const rest = withoutPaymentWords(text);
  const named = cardNames.map((name) => name.toLowerCase()).filter((name) => namesWord(rest, name));
  const longest = named.filter((name) => !named.some((other) => other !== name && other.includes(name)));
  if (longest.length === 0) return !/[a-z0-9]/.test(wordsLeft(item));
  return longest.includes(cardName.toLowerCase());
}

export interface CardPaymentProjectionInput {
  bases: CardPaymentBasis[];
  today: string;
  // From the current month on; a caller wanting later months trims the result, as a projection starting later reads the lag differently.
  months: string[];
  creditPlanOutflow: (month: string) => number;
  suppressed: (cardAccountId: number, month: string) => boolean;
  datesIn?: (pattern: InferredCardPayment, month: string) => string[];
}

// A missed cycle is one late payment, not one per date the interval passed.
function oneOverdueDate(dates: string[], today: string): string[] {
  const overdue = dates.filter((date) => date < today);
  return overdue.length <= 1 ? dates : dates.filter((date) => date >= overdue[overdue.length - 1]);
}

// The first payment clears what the card owes; each month's plan splits across its payments.
function planOver(basis: CardPaymentBasis, input: CardPaymentProjectionInput, after: string, through: string): number {
  let total = 0;
  for (let month = addMonths(after, 1); month <= through; month = addMonths(month, 1)) total += input.creditPlanOutflow(month);
  return basis.planShare * total;
}

// This month's card plan the card has not been charged yet.
function stillToCome(basis: CardPaymentBasis, input: CardPaymentProjectionInput): number {
  return Math.max(0, basis.planShare * input.creditPlanOutflow(input.today.slice(0, 7)) - basis.chargesThisMonth);
}

interface ScheduledPayment {
  month: string;
  date: string;
  amount: number;
  statementCycle?: StatementCycle;
}

interface PaymentMonth {
  month: string;
  dates: string[];
}

function paymentMonths(pattern: InferredCardPayment, input: CardPaymentProjectionInput): PaymentMonth[] {
  const thisMonth = input.today.slice(0, 7);
  const datesIn = input.datesIn ?? paymentDatesIn;
  return input.months
    .filter((month) => month >= thisMonth)
    .map((month) => {
      const scheduled = datesIn(pattern, month);
      return { month, dates: month === thisMonth ? oneOverdueDate(scheduled, input.today) : scheduled };
    })
    .filter(({ dates }) => dates.length > 0);
}

function calendarPayments(basis: CardPaymentBasis, input: CardPaymentProjectionInput): ScheduledPayment[] {
  const thisMonth = input.today.slice(0, 7);
  const scheduled: ScheduledPayment[] = [];
  let coveredThrough: string | null = null;
  let lastPaidMonth = thisMonth;
  for (const { month, dates } of paymentMonths(basis.pattern, input)) {
    let amounts: number[];
    if (coveredThrough === null) {
      // A payment covers its own month's plan (owner, 23 December 2026, #2054).
      const plan = stillToCome(basis, input) + planOver(basis, input, thisMonth, month);
      amounts = dates.map((_, i) => (i === 0 ? basis.owedSinceLastPayment : 0) + plan / dates.length);
      coveredThrough = month;
    } else {
      // A month with no payment date leaves its plan to the next payment.
      const through = addMonths(coveredThrough, monthsBetween(lastPaidMonth, month));
      const cycle = planOver(basis, input, coveredThrough, through) / dates.length;
      amounts = dates.map(() => cycle);
      coveredThrough = through;
    }
    lastPaidMonth = month;
    dates.forEach((date, i) => scheduled.push({ month, date, amount: amounts[i] }));
  }
  return scheduled;
}

function daysFromTo(first: string, last: string): number {
  return dayNumber(last) - dayNumber(first) + 1;
}

// Each day of a month carries an even part of that month's plan; today's month spreads what is still to come over its days left.
function planOfDays(basis: CardPaymentBasis, input: CardPaymentProjectionInput, from: string, through: string): number {
  const thisMonth = input.today.slice(0, 7);
  let total = 0;
  for (let month = from.slice(0, 7); month <= through.slice(0, 7); month = addMonths(month, 1)) {
    const monthEnd = getMonthEndDate(month);
    const days = daysFromTo(from > getMonthStartDate(month) ? from : getMonthStartDate(month), through < monthEnd ? through : monthEnd);
    total +=
      month === thisMonth
        ? (stillToCome(basis, input) * days) / (dayNumber(monthEnd) - dayNumber(input.today))
        : (basis.planShare * input.creditPlanOutflow(month) * days) / daysFromTo(getMonthStartDate(month), monthEnd);
  }
  return total;
}

// A statement payment clears its cycle: what the card was charged in it so far, and the plan for its days still to come (#1866).
function cycleAmount(basis: CardPaymentBasis, statement: StatementBasis, input: CardPaymentProjectionInput, cycle: StatementCycle): number {
  const charged = activityBetween(statement.activity, cycle.start, cycle.end < input.today ? cycle.end : input.today);
  const tomorrow = dateOfDayNumber(dayNumber(input.today) + 1);
  const planFrom = cycle.start > tomorrow ? cycle.start : tomorrow;
  return charged + (planFrom <= cycle.end ? planOfDays(basis, input, planFrom, cycle.end) : 0);
}


function statementPayments(basis: CardPaymentBasis, statement: StatementBasis, input: CardPaymentProjectionInput): ScheduledPayment[] {
  const { pattern } = basis;
  const paymentDay = pattern.status === "monthly-day" ? pattern.paymentDay : 0;
  const dates = paymentMonths(pattern, input).flatMap(({ month, dates }) => dates.map((date) => ({ month, date })));
  let carried = statement.carried ?? 0;
  return dates.map(({ month, date }, i) => {
    const cycle = statementCycleCleared(date, statement.closeDay, paymentDay);
    // The first runs from the day after the last cut-off paid: an unpaid cycle before it joins, an already-paid one drops out.
    const statementCycle = i === 0 ? { ...cycle, start: dateOfDayNumber(dayNumber(statement.paidThrough) + 1) } : cycle;
    if (statementCycle.start > statementCycle.end) return { month, date, amount: 0, statementCycle };
    const amount = cycleAmount(basis, statement, input, statementCycle) + carried;
    const withCarried = carried > 0 ? { ...statementCycle, carried } : statementCycle;
    carried = 0;
    return { month, date, amount, statementCycle: withCarried };
  });
}

// The cash leg left the source account but no card credit has synced, so the payment is not still to come (#2086).
function cashLegImported(basis: CardPaymentBasis, date: string, amount: number): boolean {
  const earliest = dateOfDayNumber(dayNumber(date) - PAID_EARLY_DAYS);
  return (basis.cashOutflows ?? []).some(
    (outflow) => outflow.date >= earliest && Math.abs(outflow.amount - amount) <= PAID_AMOUNT_TOLERANCE_SHARE * amount,
  );
}

function paymentsOfCard(basis: CardPaymentBasis, input: CardPaymentProjectionInput): ProjectedCardPayment[] {
  const { pattern } = basis;
  const sourceAccountId = pattern.sourceAccountId;
  if (sourceAccountId === null) return [];
  const scheduled = basis.statement ? statementPayments(basis, basis.statement, input) : calendarPayments(basis, input);
  return scheduled
    .filter(({ month }) => !input.suppressed(pattern.cardAccountId, month))
    .map(({ month, date, amount, statementCycle }) => ({
      cardAccountId: pattern.cardAccountId,
      cardName: pattern.cardName,
      sourceAccountId,
      sourceAccountName: pattern.sourceAccountName,
      month,
      date,
      amount: cents(amount),
      ...(statementCycle ? { statementCycle } : {}),
      ...(date < input.today ? { overdue: true as const } : {}),
    }))
    .filter(({ amount }) => amount > 0)
    .filter(({ date, amount }) => date >= input.today || !cashLegImported(basis, date, amount));
}

export function projectCardPayments(input: CardPaymentProjectionInput): ProjectedCardPayment[] {
  return input.bases
    .flatMap((basis) => paymentsOfCard(basis, input))
    .sort((a, b) => a.date.localeCompare(b.date) || a.cardName.localeCompare(b.cardName));
}
