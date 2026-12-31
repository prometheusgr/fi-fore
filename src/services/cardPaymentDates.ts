import { IntervalCardPayment, MonthlyDayCardPayment } from "../models/CardPaymentPattern";
import { addMonths, getMonthEndDate, getMonthStartDate, toUtcDateString } from "../utils/dateUtils";

type MonthlyDaySchedule = Pick<MonthlyDayCardPayment, "status" | "paymentDay" | "lastPaymentDate">;
type IntervalSchedule = Pick<IntervalCardPayment, "status" | "intervalDays" | "lastPaymentDate">;
export type PaymentSchedule = MonthlyDaySchedule | IntervalSchedule;

const MS_PER_DAY = 86_400_000;

export function dayNumber(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

export function dateOfDayNumber(day: number): string {
  return toUtcDateString(new Date(day * MS_PER_DAY));
}

export function paymentDateIn(month: string, day: number): string {
  const lastDay = Number(getMonthEndDate(month).slice(8, 10));
  return `${month}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

// The last payment made this date's payment when it sits nearer this date than the one before: early, or a day late.
function alreadyPaid(pattern: MonthlyDaySchedule, month: string): boolean {
  const last = dayNumber(pattern.lastPaymentDate);
  const date = dayNumber(paymentDateIn(month, pattern.paymentDay));
  const before = dayNumber(paymentDateIn(addMonths(month, -1), pattern.paymentDay));
  return Math.abs(date - last) < Math.abs(before - last);
}

function nextMonthlyDayAfter(pattern: MonthlyDaySchedule, after: string): string {
  let month = after.slice(0, 7);
  while (paymentDateIn(month, pattern.paymentDay) <= after || alreadyPaid(pattern, month)) month = addMonths(month, 1);
  return paymentDateIn(month, pattern.paymentDay);
}

// The one place that knows the models: the first payment after a date that the last one did not already make.
export function nextPaymentDateAfter(pattern: PaymentSchedule, after: string): string {
  if (pattern.status === "monthly-day") return nextMonthlyDayAfter(pattern, after);
  const last = dayNumber(pattern.lastPaymentDate);
  const steps = Math.max(1, Math.floor((dayNumber(after) - last) / pattern.intervalDays) + 1);
  return dateOfDayNumber(last + steps * pattern.intervalDays);
}

export function paymentDatesIn(pattern: PaymentSchedule, month: string): string[] {
  const end = getMonthEndDate(month);
  const dates: string[] = [];
  let date = nextPaymentDateAfter(pattern, dateOfDayNumber(dayNumber(getMonthStartDate(month)) - 1));
  while (date <= end) {
    dates.push(date);
    date = nextPaymentDateAfter(pattern, date);
  }
  return dates;
}
