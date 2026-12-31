import type { ForecastItem } from "../models/Forecast";
import { planItemLabel } from "../models/Forecast";
import type { CategoryDrift } from "../models/MonthTrends";
import type { UpdatePlanChoice, UpdatePlanData } from "../models/PlanItems";
import { roundMoney } from "../utils/moneyUtils";

export interface UpdatePlanInputs {
  thisMonth: string;
  from: string;
  // Month's drift on this line (#2430), or null when its category runs on plan.
  drift: CategoryDrift | null;
  // The category's spend this month so far.
  soFar: number | null;
  // Needs review's charge, which leads the choices.
  charge?: number;
}

// A plan line is a budget in whole dollars, as Month shows the average; halves round away from zero on either side.
const wholeDollars = (amount: number) => Math.sign(amount) * Math.round(Math.abs(amount));

// The line moves by the gap between a month's spend and the plan, so a category with several lines moves only this one.
function driftChoices(item: ForecastItem, drift: CategoryDrift): UpdatePlanChoice[] {
  const months = drift.months;
  if (!months.length) return [];
  const highest = months.reduce((top, month) => (month.actual > top.actual ? month : top));
  const average: UpdatePlanChoice = { key: "average", amount: wholeDollars(item.amount - drift.gap), months: [months[0].month, months[months.length - 1].month] };
  const top: UpdatePlanChoice = { key: "highest", amount: wholeDollars(item.amount - (highest.actual - drift.plan)), months: [highest.month] };
  return top.amount === average.amount ? [average] : [average, top];
}

/** What Update plan shows for a line: its months against the plan, and the amounts to pick from */
export function updatePlanData(item: ForecastItem, inputs: UpdatePlanInputs): UpdatePlanData {
  const { drift, soFar, charge } = inputs;
  const bars = drift ? drift.months.map((m) => ({ month: m.month, actual: m.actual, soFar: false })) : [];
  if (drift && soFar !== null) bars.push({ month: inputs.thisMonth, actual: soFar, soFar: true });
  const choices = [...(charge !== undefined ? [{ key: "charge" as const, amount: roundMoney(charge), months: [] }] : []), ...(drift ? driftChoices(item, drift) : [])];
  return {
    item,
    label: planItemLabel(item),
    bars,
    plan: drift ? drift.plan : null,
    drift: drift && drift.kind !== "unplanned" ? { direction: drift.kind, gap: Math.abs(drift.gap), average: drift.average, monthsRunning: drift.monthsRunning } : null,
    choices,
    otherAmount: choices[0]?.amount ?? item.amount,
    from: inputs.from,
    thisMonth: inputs.thisMonth,
  };
}
