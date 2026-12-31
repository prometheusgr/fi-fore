import type { GoalPlanItem, GoalProgress } from "../models/SavingsGoal";
import { addMonths, monthsBetween } from "../utils/dateUtils";
import { occurrencesPerYear } from "../utils/forecastApplicability";

const MONTHS_PER_YEAR = 12;
const CENTS = 100;

const toCents = (dollars: number): number => Math.round(dollars * CENTS);

/** The amount a month, rounded up to the cent, that reaches `remaining` over firstMonth..targetMonth; null when the target is earlier */
export function monthlyToReach(remaining: number, firstMonth: string, targetMonth: string): number | null {
  const months = monthsBetween(firstMonth, targetMonth) + 1;
  if (months < 1) return null;
  return Math.ceil(toCents(remaining) / months) / CENTS;
}

/** This month takes a contribution until one is reconciled in it */
export function nextContributionMonth(currentMonth: string, contributedThisMonth: boolean): string {
  return contributedThisMonth ? addMonths(currentMonth, 1) : currentMonth;
}

// Under a cent a month never reaches anything, so it counts as no pace.
function monthlyPaceOf(item: GoalPlanItem | null): number | null {
  if (!item || item.amount >= 0) return null;
  const pace = (Math.abs(item.amount) * occurrencesPerYear(item)) / MONTHS_PER_YEAR;
  return toCents(pace) > 0 ? pace : null;
}

export interface GoalProgressInput {
  amount: number;
  saved: number;
  contributedThisMonth: boolean;
  currentMonth: string;
  planItem: GoalPlanItem | null;
}

/** Saved so far against the amount, and the month the plan item's pace reaches it */
export function goalProgress({ amount, saved, contributedThisMonth, currentMonth, planItem }: GoalProgressInput): GoalProgress {
  const left = Math.max(0, toCents(amount) - toCents(saved)) / CENTS;
  const monthlyPace = monthlyPaceOf(planItem);
  const planEndMonth = planItem?.end_month ?? null;
  if (left === 0) return { saved, left, monthlyPace, reachedMonth: null, status: "reached", planEndMonth };
  if (monthlyPace === null) return { saved, left, monthlyPace, reachedMonth: null, status: "no-plan-item", planEndMonth };
  const months = Math.ceil(toCents(left) / toCents(monthlyPace));
  const reachedMonth = addMonths(nextContributionMonth(currentMonth, contributedThisMonth), months - 1);
  const status = planEndMonth && reachedMonth > planEndMonth ? "past-plan-end" : "on-pace";
  return { saved, left, monthlyPace, reachedMonth, status, planEndMonth };
}
