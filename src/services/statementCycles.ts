import { CardActivity, StatementCycle } from "../models/CardPaymentPattern";
import { addMonths } from "../utils/dateUtils";
import { dateOfDayNumber, dayNumber, paymentDateIn } from "./cardPaymentDates";

function closeDateBefore(date: string, closeDay: number): string {
  const sameMonth = paymentDateIn(date.slice(0, 7), closeDay);
  return sameMonth < date ? sameMonth : paymentDateIn(addMonths(date.slice(0, 7), -1), closeDay);
}

export function statementCycleBefore(paymentDate: string, closeDay: number): StatementCycle {
  const end = closeDateBefore(paymentDate, closeDay);
  const start = dateOfDayNumber(dayNumber(closeDateBefore(end, closeDay)) + 1);
  return { closeDay, start, end };
}

// A payment the day its cycle closes pays the cycle before, unless a short month clamped the payment day onto that close.
export function statementCycleCleared(paymentDate: string, closeDay: number, paymentDay: number): StatementCycle {
  const month = paymentDate.slice(0, 7);
  const clampedOntoClose =
    paymentDay > closeDay && paymentDate === paymentDateIn(month, closeDay) && paymentDate === paymentDateIn(month, paymentDay);
  return statementCycleBefore(clampedOntoClose ? dateOfDayNumber(dayNumber(paymentDate) + 1) : paymentDate, closeDay);
}

export function activityBetween(activity: CardActivity[], start: string, end: string): number {
  return activity.reduce((sum, a) => (a.date >= start && a.date <= end ? sum + a.amount : sum), 0);
}
