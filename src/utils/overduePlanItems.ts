import type { PastCharge } from "../models/Reconciliation";
import { getMonthEndDate } from "./dateUtils";

export interface PlanItemDue {
  today: string;
  lastPaidDates: Map<number, string>;
}

// Plan items carry no due day yet (#1332), so it is the day the item's last match landed on.
export function planItemDueDate(month: string, lastPaidDate: string | undefined): string | null {
  if (lastPaidDate === undefined) return null;
  const monthEnd = getMonthEndDate(month);
  const day = Math.min(Number(lastPaidDate.slice(8, 10)), Number(monthEnd.slice(8, 10)));
  return `${month}-${String(day).padStart(2, "0")}`;
}

export function lastPaidDates(pastCharges: Map<number, PastCharge[]>): Map<number, string> {
  return new Map([...pastCharges].flatMap(([id, charges]): Array<[number, string]> => (charges[0] ? [[id, charges[0].date]] : [])));
}
