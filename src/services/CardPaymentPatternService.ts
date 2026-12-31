import { AsyncLocalStorage } from "node:async_hooks";
import { AccountRepository } from "../repositories/AccountRepository";
import { TransactionRepository } from "../repositories/TransactionRepository";
import type { LoanRepository } from "../repositories/LoanRepository";
import { Account, AccountType, isClosed } from "../models/Account";
import {
  CardActivity,
  CardPayment,
  CardPaymentBases,
  CardPaymentPattern,
  InferredCardPayment,
  SmallStepCardPayments,
  IntervalCardPayment,
  MonthlyDayCardPayment,
  PaidCardPayment,
  StatementBasis,
  StatementCycle,
} from "../models/CardPaymentPattern";
import { CardChoices, CardDraft, ForecastItem } from "../models/Forecast";
import { addMonths, getCurrentDate, getMonthEndDate, getMonthStartDate, monthsBetween } from "../utils/dateUtils";
import { coversCardPayment } from "./cardPaymentProjection";
import { dateOfDayNumber, dayNumber, nextPaymentDateAfter } from "./cardPaymentDates";
import { activityBetween, statementCycleCleared } from "./statementCycles";

// Two payments on the same day can be coincidence; three monthly cycles show a habit.
export const MIN_CARD_PAYMENTS_TO_INFER = 3;
// A card paid in full clears about what it was charged; refunds are a sliver of it, and a balance paid in small steps from an account fi-fore cannot see reads as no habit, the safe miss (#1904).
export const MIN_PAYMENT_SHARE_OF_CHARGES = 0.5;
// Small steps are a habit when they add up to a tenth of what was charged; a refund or a cashback is a sliver of it (#2730).
export const MIN_SMALL_STEP_SHARE_OF_CHARGES = 0.1;
// A year sees every month's weekend shifts once, and a changed habit ages out within it.
export const CARD_PAYMENT_HISTORY_MONTHS = 12;
// Three months of charges smooth one big purchase yet follow a card the household stopped using.
export const CARD_PLAN_SHARE_MONTHS = 3;

const DAYS_IN_LONGEST_MONTH = 31;

interface Card {
  id: number;
  name: string;
}

function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}

// Cut the month circle at its widest gap, so a turn-of-month habit reads as one cluster (the 30th sits beside the 1st).
function unwrapMonthEnd(days: number[]): number[] {
  const sorted = [...days].sort((a, b) => a - b);
  const last = sorted[sorted.length - 1];
  let cutAfter = last;
  let widest = sorted[0] + DAYS_IN_LONGEST_MONTH - last;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > widest) {
      widest = gap;
      cutAfter = sorted[i - 1];
    }
  }
  if (cutAfter === last) return sorted;
  return sorted.map((day) => (day <= cutAfter ? day + DAYS_IN_LONGEST_MONTH : day)).sort((a, b) => a - b);
}

// Even with weekend shifts monthly payments land 25+ days apart; the day-of-month model reads credits closer than this as one cycle's.
export const MIN_DAYS_BETWEEN_CARD_PAYMENTS = 20;
// A weekend or bank holiday moves a monthly payment two or three days at most.
export const MONTHLY_DAY_TOLERANCE_DAYS = 3;
// Paid on payday, a bank holiday moves a payment a day or two; the weekday itself holds.
export const INTERVAL_TOLERANCE_DAYS = 2;
// One payment in four may stray (a late month, a one-off) before the habit reads as no habit.
export const MIN_PATTERN_FIT_SHARE = 0.75;
// Refunds and cashback run a fraction of a card's usual payment; a real payment rarely falls under a quarter of it.
export const SMALL_CREDIT_SHARE = 0.25;
// A steady 28-day gap is every 4 weeks, which drifts through the month, so a monthly habit's median gap starts at 29.
export const SHORTEST_MONTHLY_GAP_DAYS = 29;
// The longest month plus a weekend shift; wider is every 5 weeks or every other month.
export const LONGEST_MONTHLY_GAP_DAYS = DAYS_IN_LONGEST_MONTH + MONTHLY_DAY_TOLERANCE_DAYS;
// One payment's cash leg and its card side post within a long weekend of each other.
export const SAME_PAYMENT_MAX_DAYS = 4;
// A statement paid in full matches its charges to the cent; 2% leaves room for a small charge imported a day off its posting date.
export const STATEMENT_FIT_TOLERANCE_SHARE = 0.02;
// A late or skipped payment happens; two missed cycles in a row mean the card was closed or moved to an account fi-fore does not see.
export const STALE_AFTER_MISSED_CYCLES = 2;

// Paired to a transfer first (a refund never is), then the larger of two paired; between unpaired the first stays.
function outranks(a: CardPayment, b: CardPayment): boolean {
  const aPaired = isPaired(a);
  if (aPaired !== isPaired(b)) return aPaired;
  return aPaired && a.amount > b.amount;
}

// A window runs from the first credit it saw, so a larger payment that replaces it cannot pull the next month's payment into the window (#1904).
function onePaymentWithin(days: number, payments: CardPayment[]): CardPayment[] {
  const kept: CardPayment[] = [];
  let windowStart = 0;
  for (const payment of [...payments].sort((a, b) => a.date.localeCompare(b.date))) {
    const last = kept[kept.length - 1];
    if (last && dayNumber(payment.date) - windowStart < days) {
      if (outranks(payment, last)) kept[kept.length - 1] = payment;
    } else {
      kept.push(payment);
      windowStart = dayNumber(payment.date);
    }
  }
  return kept;
}

function wrapDay(day: number): number {
  return day > DAYS_IN_LONGEST_MONTH ? day - DAYS_IN_LONGEST_MONTH : day;
}

// The middle day; an even split across month end reads as the last day before it, a day a payment fell on, not the 31st between them.
function paymentDayOf(days: number[]): number {
  const middle = Math.floor(days.length / 2);
  const crossesMonthEnd = days.length % 2 === 0 && days[middle - 1] <= DAYS_IN_LONGEST_MONTH && days[middle] > DAYS_IN_LONGEST_MONTH;
  return crossesMonthEnd ? days[middle - 1] : medianDay(days);
}

function medianDay(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  // An even split reads as the earlier day: planning cash a day early is the safe miss.
  return sorted.length % 2 === 1 ? sorted[middle] : Math.floor((sorted[middle - 1] + sorted[middle]) / 2);
}

// The account most payments came from; a tie goes to the one that paid most recently.
function usualSource(payments: CardPayment[]): Pick<CardPayment, "sourceAccountId" | "sourceAccountName"> {
  const tally = new Map<number, { name: string | null; count: number; latest: string }>();
  for (const { sourceAccountId, sourceAccountName, date } of payments) {
    if (sourceAccountId === null) continue;
    const seen = tally.get(sourceAccountId);
    tally.set(sourceAccountId, {
      name: sourceAccountName,
      count: (seen?.count ?? 0) + 1,
      latest: seen && seen.latest > date ? seen.latest : date,
    });
  }
  const ranked = [...tally.entries()].sort(
    ([, a], [, b]) => b.count - a.count || b.latest.localeCompare(a.latest),
  );
  if (ranked.length === 0) return { sourceAccountId: null, sourceAccountName: null };
  const [id, { name }] = ranked[0];
  return { sourceAccountId: id, sourceAccountName: name };
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function isPaired(payment: CardPayment): boolean {
  return payment.sourceAccountId !== null;
}

// A refund never pairs to a transfer, so a small paired credit is a real payment.
function withoutSmallUnpairedCredits(payments: CardPayment[]): CardPayment[] {
  if (payments.length === 0) return payments;
  const typical = medianOf(payments.map((p) => p.amount));
  return payments.filter((p) => isPaired(p) || p.amount >= SMALL_CREDIT_SHARE * typical);
}

function fitShare<T>(items: T[], fits: (item: T) => boolean): number {
  return items.length === 0 ? 0 : items.filter(fits).length / items.length;
}

function daysApartOnMonthCircle(a: number, b: number): number {
  const apart = Math.abs(a - b);
  return Math.min(apart, DAYS_IN_LONGEST_MONTH - apart);
}

function latestDate(payments: CardPayment[]): string {
  return payments.reduce((latest, p) => (p.date > latest ? p.date : latest), payments[0].date);
}

type Habit<T> = Omit<T, "cardAccountId" | "cardName">;

// Every payment votes, so a second steady payment a month is no monthly habit; on a card paid by transfer, an unpaired credit a cycle passed over is a return.
function monthlyDayVoters(payments: CardPayment[], cycles: CardPayment[]): CardPayment[] {
  if (!payments.some(isPaired)) return payments;
  return payments.filter((p) => isPaired(p) || cycles.includes(p));
}

// A card paid most months, so one paid on the 15th each quarter is no monthly habit.
function coversMostMonths(cycles: CardPayment[]): boolean {
  const months = monthsBetween(cycles[0].date.slice(0, 7), cycles[cycles.length - 1].date.slice(0, 7)) + 1;
  return cycles.length >= MIN_PATTERN_FIT_SHARE * months;
}

// On a card paid by transfer, an unpaired credit off the habit's day is a return, not a payment (#1904).
function offDayReturn(payment: CardPayment, paymentDay: number): boolean {
  return !isPaired(payment) && daysApartOnMonthCircle(dayOfMonth(payment.date), paymentDay) > MONTHLY_DAY_TOLERANCE_DAYS;
}

function monthlyDayHabit(payments: CardPayment[]): Habit<MonthlyDayCardPayment> | null {
  const cycles = onePaymentWithin(MIN_DAYS_BETWEEN_CARD_PAYMENTS, payments);
  if (cycles.length < MIN_CARD_PAYMENTS_TO_INFER || !coversMostMonths(cycles)) return null;
  const days = unwrapMonthEnd(cycles.map((p) => dayOfMonth(p.date)));
  const paymentDay = wrapDay(paymentDayOf(days));
  const near = (p: CardPayment) => daysApartOnMonthCircle(dayOfMonth(p.date), paymentDay) <= MONTHLY_DAY_TOLERANCE_DAYS;
  if (fitShare(monthlyDayVoters(payments, cycles), near) < MIN_PATTERN_FIT_SHARE) return null;
  const paid = payments.some(isPaired) ? cycles.filter((p) => !offDayReturn(p, paymentDay)) : cycles;
  const paidDays = unwrapMonthEnd(paid.map((p) => dayOfMonth(p.date)));
  return {
    status: "monthly-day",
    paymentDay: wrapDay(paymentDayOf(paidDays)),
    earliestDay: wrapDay(paidDays[0]),
    latestDay: wrapDay(paidDays[paidDays.length - 1]),
    ...usualSource(paid),
    paymentCount: paid.length,
    lastPaymentDate: latestDate(paid),
  };
}

// A payment falls one interval after another; a return between two paydays has none before it (#1904).
function followsAtInterval(payment: CardPayment, all: CardPayment[], intervalDays: number): boolean {
  return all.some((other) => Math.abs(dayNumber(payment.date) - dayNumber(other.date) - intervalDays) <= INTERVAL_TOLERANCE_DAYS);
}

function intervalHabit(payments: CardPayment[], today: string): Habit<IntervalCardPayment> | null {
  const sorted = [...payments].sort((a, b) => a.date.localeCompare(b.date));
  const gaps = sorted.slice(1).map((p, i) => dayNumber(p.date) - dayNumber(sorted[i].date));
  const intervalDays = Math.round(medianOf(gaps));
  if (fitShare(gaps, (gap) => Math.abs(gap - intervalDays) <= INTERVAL_TOLERANCE_DAYS) < MIN_PATTERN_FIT_SHARE) return null;
  const onRhythm = payments.some(isPaired) ? sorted.filter((p) => isPaired(p) || followsAtInterval(p, sorted, intervalDays)) : sorted;
  const lastPaymentDate = latestDate(onRhythm);
  const yesterday = dateOfDayNumber(dayNumber(today) - 1);
  return {
    status: "interval",
    intervalDays,
    ...usualSource(onRhythm),
    paymentCount: onRhythm.length,
    lastPaymentDate,
    nextPaymentDate: nextPaymentDateAfter({ status: "interval", intervalDays, lastPaymentDate }, yesterday),
  };
}

// A day of the month reads more naturally, but only for payments about a month apart.
function pickHabit(payments: CardPayment[], today: string): Habit<InferredCardPayment> | null {
  const interval = intervalHabit(payments, today);
  const monthApart = interval === null || (interval.intervalDays >= SHORTEST_MONTHLY_GAP_DAYS && interval.intervalDays <= LONGEST_MONTHLY_GAP_DAYS);
  if (!monthApart) return interval;
  return monthlyDayHabit(payments) ?? interval;
}

// One payment a cycle, the same reading the day-of-month model votes with; given the habit's day, a return off it is no payment.
export function paymentCycles(allPayments: CardPayment[], paymentDay?: number): CardPayment[] {
  const cycles = onePaymentWithin(MIN_DAYS_BETWEEN_CARD_PAYMENTS, onePaymentWithin(SAME_PAYMENT_MAX_DAYS, withoutSmallUnpairedCredits(allPayments)));
  if (paymentDay === undefined || !allPayments.some(isPaired)) return cycles;
  return cycles.filter((p) => !offDayReturn(p, paymentDay));
}

function cents(amount: number): number {
  return Math.round(amount * 100);
}

function isOtherSideOf(credit: CardPayment, payment: CardPayment): boolean {
  return cents(credit.amount) === cents(payment.amount) && Math.abs(dayNumber(credit.date) - dayNumber(payment.date)) <= SAME_PAYMENT_MAX_DAYS;
}

// An unpaired credit that is no cycle's payment, nor its card side, is a refund the statement nets against its charges.
export function refundsAmong(allPayments: CardPayment[], cycles: CardPayment[]): CardActivity[] {
  return allPayments
    .filter((p) => !isPaired(p) && !cycles.includes(p) && !cycles.some((cycle) => isOtherSideOf(p, cycle)))
    .map((p) => ({ date: p.date, amount: -p.amount }));
}

interface CloseDayFit {
  closeDay: number;
  share: number;
  error: number;
}

interface StatementHistory {
  cycles: Pick<CardPayment, "date" | "amount">[];
  activity: CardActivity[];
  historyStart: string;
  paymentDay: number;
}

// Only a cycle the card's history fully holds can say whether its payment cleared it.
function closeDayFit(closeDay: number, { cycles, activity, historyStart, paymentDay }: StatementHistory): CloseDayFit | null {
  let read = 0;
  let fitting = 0;
  let error = 0;
  for (const payment of cycles) {
    const { start, end } = statementCycleCleared(payment.date, closeDay, paymentDay);
    if (start < historyStart) continue;
    const miss = Math.abs(payment.amount - activityBetween(activity, start, end));
    read += 1;
    error += miss;
    if (miss <= STATEMENT_FIT_TOLERANCE_SHARE * payment.amount) fitting += 1;
  }
  if (read < MIN_CARD_PAYMENTS_TO_INFER || fitting < MIN_PATTERN_FIT_SHARE * read) return null;
  return { closeDay, share: fitting / read, error: cents(error) };
}

function fitsAlike(a: CloseDayFit, b: CloseDayFit): boolean {
  return a.share === b.share && a.error === b.error;
}

// The close day whose cycles best match one payment a cycle; none when a balance carries.
export function inferStatementCloseDay(
  cycles: Pick<CardPayment, "date" | "amount">[],
  activity: CardActivity[],
  historyStart: string,
  paymentDay: number,
): number | null {
  const fits: CloseDayFit[] = [];
  for (let closeDay = 1; closeDay <= DAYS_IN_LONGEST_MONTH; closeDay++) {
    const fit = closeDayFit(closeDay, { cycles, activity, historyStart, paymentDay });
    if (fit) fits.push(fit);
  }
  if (fits.length === 0) return null;
  const best = fits.reduce((a, b) => (b.share > a.share || (b.share === a.share && b.error < a.error) ? b : a));
  // Days with no charge between them cut the same cycles; the middle one misses the real close by least.
  const alike = fits.filter((fit) => fitsAlike(fit, best)).map((fit) => fit.closeDay);
  const middle = wrapDay(medianDay(unwrapMonthEnd(alike)));
  return alike.includes(middle) ? middle : best.closeDay;
}

function isStale(habit: InferredCardPayment, today: string): boolean {
  const cycleDays = habit.status === "interval" ? habit.intervalDays : DAYS_IN_LONGEST_MONTH;
  return dayNumber(today) - dayNumber(habit.lastPaymentDate) > STALE_AFTER_MISSED_CYCLES * cycleDays;
}

// Credits that no transfer ties to a payment must clear a good part of what the card was charged, or they are refunds.
function clearCharges(payments: CardPayment[], charges: CardActivity[] | undefined): boolean {
  if (!charges || payments.some(isPaired)) return true;
  const charged = charges.reduce((sum, c) => sum + c.amount, 0);
  return charged <= 0 || payments.reduce((sum, p) => sum + p.amount, 0) >= MIN_PAYMENT_SHARE_OF_CHARGES * charged;
}

// A credit that equals an earlier charge is a full return, unless every credit does (a rent-only card is paid charge by charge): then none can be told apart (#1934).
function withoutReturnedCharges(payments: CardPayment[], charges: CardActivity[] | undefined): CardPayment[] {
  if (!charges || payments.some(isPaired)) return payments;
  const open = [...charges];
  const isReturn = (credit: CardPayment) => {
    const at = open.findIndex((c) => c.date <= credit.date && cents(c.amount) === cents(credit.amount));
    if (at >= 0) open.splice(at, 1);
    return at >= 0;
  };
  const sorted = [...payments].sort((a, b) => a.date.localeCompare(b.date));
  const returned = new Set(sorted.filter(isReturn));
  const rest = payments.filter((p) => !returned.has(p));
  return rest.length > 0 && clearCharges(rest, charges) ? rest : payments;
}

// Credits that clear under half the charges, yet land most months for three: shown as a habit, never projected (#2730).
function smallStepHabit(card: Card, credited: CardPayment[], charges: CardActivity[], today: string): SmallStepCardPayments | null {
  const cycles = onePaymentWithin(MIN_DAYS_BETWEEN_CARD_PAYMENTS, credited);
  if (cycles.length < MIN_CARD_PAYMENTS_TO_INFER || !coversMostMonths(cycles)) return null;
  const paid = credited.reduce((sum, p) => sum + p.amount, 0);
  const charged = charges.reduce((sum, c) => sum + c.amount, 0);
  const lastPaymentDate = latestDate(credited);
  if (paid < MIN_SMALL_STEP_SHARE_OF_CHARGES * charged) return null;
  if (dayNumber(today) - dayNumber(lastPaymentDate) > STALE_AFTER_MISSED_CYCLES * DAYS_IN_LONGEST_MONTH) return null;
  const months = monthsBetween(cycles[0].date.slice(0, 7), cycles[cycles.length - 1].date.slice(0, 7)) + 1;
  return {
    status: "small-steps",
    cardAccountId: card.id,
    cardName: card.name,
    paymentCount: credited.length,
    monthlyAmount: cents(paid / months) / 100,
    lastPaymentDate,
  };
}

export function inferCardPaymentPattern(
  card: Card,
  allPayments: CardPayment[],
  today: string = getCurrentDate(),
  charges?: CardActivity[],
): CardPaymentPattern {
  const named = { cardAccountId: card.id, cardName: card.name };
  const credited = onePaymentWithin(SAME_PAYMENT_MAX_DAYS, withoutReturnedCharges(withoutSmallUnpairedCredits(allPayments), charges));
  const clears = clearCharges(credited, charges);
  const payments = clears ? credited : [];
  if (!clears && charges) {
    const smallSteps = smallStepHabit(card, credited, charges, today);
    if (smallSteps) return smallSteps;
  }
  const insufficient = { status: "insufficient" as const, ...named, paymentCount: payments.length };
  // Three monthly cycles, whatever the model: a few weeks of top-ups is no habit yet.
  if (onePaymentWithin(MIN_DAYS_BETWEEN_CARD_PAYMENTS, payments).length < MIN_CARD_PAYMENTS_TO_INFER) return insufficient;
  const habit = pickHabit(payments, today);
  if (habit) {
    const inferred = { ...named, ...habit } as InferredCardPayment;
    if (!isStale(inferred, today)) return inferred;
    const { sourceAccountId, sourceAccountName, paymentCount, lastPaymentDate } = inferred;
    return { status: "stale", ...named, sourceAccountId, sourceAccountName, paymentCount, lastPaymentDate };
  }
  return { status: "irregular", ...named, ...usualSource(payments), paymentCount: payments.length, lastPaymentDate: latestDate(payments) };
}

interface CardHistory {
  pattern: CardPaymentPattern;
  payments: CardPayment[];
  charges: CardActivity[];
}

function historyStartOf(since: string, payments: CardPayment[], charges: CardActivity[]): string {
  const dates = [...payments, ...charges].map((row) => row.date).sort();
  return dates.length === 0 || dates[0] < since ? since : dates[0];
}

// A day-of-month payer whose payments clear one cycle's charges pays a statement; one paid every N days pays a running balance.
function statementOf(history: CardHistory, charges: CardActivity[], since: string): StatementBasis | undefined {
  const { pattern } = history;
  if (pattern.status !== "monthly-day") return undefined;
  const cycles = paymentCycles(history.payments, pattern.paymentDay);
  const activity = [...charges, ...refundsAmong(history.payments, cycles)].sort((a, b) => a.date.localeCompare(b.date));
  const historyStart = historyStartOf(since, history.payments, charges);
  const closeDay = inferStatementCloseDay(cycles, activity, historyStart, pattern.paymentDay);
  if (closeDay === null) return undefined;
  const lastPayment = cycles[cycles.length - 1];
  const lastStatement = statementCycleCleared(lastPayment.date, closeDay, pattern.paymentDay);
  const carried = lastStatement.start < historyStart ? 0 : leftOfStatement(lastStatement, lastPayment, history.payments, activity);
  return { closeDay, activity, paidThrough: lastStatement.end, carried };
}

// The one stray a fit allows may be a partial payment: whatever its payment and every one after the close left is still owed.
export function leftOfStatement(statement: StatementCycle, clearedBy: CardPayment, allPayments: CardPayment[], activity: CardActivity[]): number {
  const owed = activityBetween(activity, statement.start, statement.end);
  const paid = onePaymentWithin(SAME_PAYMENT_MAX_DAYS, withoutSmallUnpairedCredits(allPayments))
    .filter((p) => p.date > statement.end || p.date >= clearedBy.date)
    .reduce((sum, p) => sum + p.amount, 0);
  const left = owed - paid;
  return left > STATEMENT_FIT_TOLERANCE_SHARE * owed ? cents(left) / 100 : 0;
}

export interface PaidCardPaymentPlan {
  items: ForecastItem[];
  matchedTransactionIds: Set<number>;
}

type CardActivityRows = [Array<CardPayment & { cardAccountId: number }>, Array<CardActivity & { cardAccountId: number }>];

interface LoadMemo {
  reads: Map<string, Promise<CardActivityRows>>;
  bases: Map<string, Promise<CardPaymentBases>>;
}

export class CardPaymentPatternService {
  // One load's reads by window and its bases by day, so its lookups share a scan (#2265, #2089); gone when the load ends, never shared between loads.
  private readonly loadReads = new AsyncLocalStorage<LoadMemo>();

  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly transactionRepo: TransactionRepository,
    private readonly loanRepo?: Pick<LoanRepository, "getAll">,
  ) {}

  // What each inferred card owes now and its share of the credit plan, which is per type, not per card (#1865).
  getProjectionBases(today: string = getCurrentDate()): Promise<CardPaymentBases> {
    const memo = this.loadReads.getStore()?.bases;
    const shared = memo?.get(today);
    if (shared) return shared;
    const bases = this.loadProjectionBases(today);
    memo?.set(today, bases);
    return bases;
  }

  private async loadProjectionBases(today: string): Promise<CardPaymentBases> {
    const accounts = await this.accountRepo.getAllAccounts();
    const since = historySince(today);
    const allHistories = await this.historiesOf(accounts, since, today);
    // Every card's name, so a plan item naming a closed card still names a card (coversCardPayment).
    const cardNames = allHistories.map((h) => h.pattern.cardName);
    const cards = allHistories.map(({ pattern }) => ({ cardAccountId: pattern.cardAccountId, cardName: pattern.cardName }));
    // A closed card owes nothing to project; a card last paid from a closed account still pays from cash (#1888).
    const closedIds = new Set(accounts.filter(isClosed).map((account) => account.id));
    const histories = allHistories.filter((h) => !closedIds.has(h.pattern.cardAccountId));
    const patterns = histories.map((h) => h.pattern);
    const inferred = inferredFromCash(histories, accounts);
    if (inferred.length === 0) return { cardNames, cards, bases: [] };
    const thisMonth = today.slice(0, 7);
    const charges = await this.transactionRepo.getCardCharges(
      getMonthStartDate(addMonths(thisMonth, 1 - CARD_PLAN_SHARE_MONTHS)),
      getMonthStartDate(thisMonth),
      today,
    );
    const totalRecent = patterns.reduce((sum, p) => sum + (charges.get(p.cardAccountId)?.recent ?? 0), 0);
    const shareOf = (cardId: number) =>
      totalRecent > 0 ? (charges.get(cardId)?.recent ?? 0) / totalRecent : 1 / patterns.length;
    const bases = await Promise.all(
      inferred.map(async (history) => {
        const { pattern } = history;
        const statement = statementOf(history, history.charges, since);
        return {
          pattern,
          owedSinceLastPayment: Math.max(
            0,
            -(await this.transactionRepo.getCardNetSincePayment(pattern.cardAccountId, pattern.lastPaymentDate, today)),
          ),
          chargesThisMonth: charges.get(pattern.cardAccountId)?.thisMonth ?? 0,
          planShare: shareOf(pattern.cardAccountId),
          cashOutflows:
            pattern.sourceAccountId === null ? [] : await this.transactionRepo.getUnpairedOutflows(pattern.sourceAccountId, pattern.lastPaymentDate, today),
          ...(statement ? { statement } : {}),
        };
      }),
    );
    return { cardNames, cards, bases };
  }

  // The month's payments to the cards inferred as of its last day so far (#2270); a plan item for a card's payment, or matched to it, keeps it (#2260).
  async getPaidCardPayments(month: string, plan: PaidCardPaymentPlan, today: string): Promise<PaidCardPayment[]> {
    if (month > today.slice(0, 7)) return [];
    const monthEnd = getMonthEndDate(month);
    const asOf = monthEnd < today ? monthEnd : today;
    const accounts = await this.accountRepo.getAllAccounts();
    const histories = await this.historiesOf(accounts, historySince(asOf), asOf);
    const cardNames = histories.map((h) => h.pattern.cardName);
    const inferredIds = new Set(inferredFromCash(histories, accounts).map((h) => h.pattern.cardAccountId));
    const paid = await this.transactionRepo.getCashPaymentsToCards(getMonthStartDate(month), asOf);
    return paid.filter(
      (payment) =>
        inferredIds.has(payment.cardAccountId) &&
        !plan.matchedTransactionIds.has(payment.transactionId) &&
        !plan.items.some((item) => coversCardPayment(item, payment, cardNames)),
    );
  }

  // Runs one page load so every card history lookup inside it reads each window once.
  sharingReads<T>(load: () => Promise<T>): Promise<T> {
    return this.loadReads.run({ reads: new Map(), bases: new Map() }, load);
  }

  async getPatterns(today: string = getCurrentDate()): Promise<CardPaymentPattern[]> {
    const histories = await this.historiesOf(await this.accountRepo.getAllAccounts(), historySince(today), today);
    return histories.map((h) => h.pattern);
  }

  /** The plan form's Pays card (#2731): open cards, and the one the item as the form stands pays, by its saved card or else its words */
  async cardChoices(stored: ForecastItem | null, draft: CardDraft): Promise<CardChoices> {
    const cards = await this.cardsOf(await this.accountRepo.getAllAccounts());
    const names = cards.map((card) => card.name);
    const item = { id: 0, category: "", amount: 0, frequency: "once", ...stored, ...draft } as ForecastItem;
    const paid = cards.filter((card) => coversCardPayment(item, { cardAccountId: card.id, cardName: card.name }, names));
    const pays = paid.length === 1 ? paid[0].id : null;
    return {
      cards: cards.filter((card) => !isClosed(card) || card.id === pays).map((card) => ({ id: card.id, name: isClosed(card) ? `${card.name} (closed)` : card.name })),
      pays,
      paysEveryCard: paid.length > 1,
    };
  }

  // A loan is paid by its planned payment, not a card habit (#2149).
  private async cardsOf(accounts: Account[]): Promise<Account[]> {
    const loanIds = new Set(((await this.loanRepo?.getAll()) ?? []).map((loan) => loan.account_id));
    return accounts.filter((a) => a.account_type === AccountType.CREDIT && !loanIds.has(a.id));
  }

  private async historiesOf(accounts: Account[], since: string, today: string): Promise<CardHistory[]> {
    const [[payments, chargeDays], cards] = await Promise.all([this.cardActivity(since, today), this.cardsOf(accounts)]);
    return cards
      .map((card) => {
        const own = payments.filter((p) => p.cardAccountId === card.id);
        const charges = chargeDays.filter((c) => c.cardAccountId === card.id).map(({ date, amount }) => ({ date, amount }));
        return { pattern: inferCardPaymentPattern(card, own, today, charges), payments: own, charges };
      });
  }

  private cardActivity(since: string, through: string): Promise<CardActivityRows> {
    const reads = this.loadReads.getStore()?.reads;
    const key = `${since}|${through}`;
    const shared = reads?.get(key);
    if (shared) return shared;
    const read = Promise.all([this.transactionRepo.getCardPayments(since, through), this.transactionRepo.getCardChargeDays(since, through)]);
    reads?.set(key, read);
    return read;
  }
}

// Only a payment from a cash account moves cash; one from an investment sweep is left as today.
function inferredFromCash(histories: CardHistory[], accounts: Account[]): Array<CardHistory & { pattern: InferredCardPayment }> {
  const cashIds = new Set(accounts.filter((a) => a.account_type === AccountType.CASH).map((a) => a.id));
  return histories.filter(
    (h): h is CardHistory & { pattern: InferredCardPayment } =>
      (h.pattern.status === "monthly-day" || h.pattern.status === "interval") &&
      h.pattern.sourceAccountId !== null &&
      cashIds.has(h.pattern.sourceAccountId),
  );
}

function historySince(today: string): string {
  return getMonthStartDate(addMonths(today.slice(0, 7), 1 - CARD_PAYMENT_HISTORY_MONTHS));
}
