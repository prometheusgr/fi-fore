import { cardLinkOf, planItemLabel, type ForecastCancellation, type ForecastItem } from "../models/Forecast";
import type { Scenario } from "../models/Scenario";
import type { PlanItemChange, PlanItemReplacement, WhatIfPlanItemChoice } from "../models/WhatIfPage";
import { hasAnchorMonth, itemOccursInMonth, monthsBetweenOccurrences } from "../utils/forecastApplicability";
import { addMonths } from "../utils/dateUtils";

type WhatIfMonths = Pick<Scenario, "start_month" | "end_month">;
type LineFields = Pick<
  ForecastItem,
  "category" | "amount" | "frequency" | "interval_months" | "target_month" | "end_month" | "title" | "notes" | "account_type" | "card_account_id"
>;

/** The line A plan item changes… stores: the plan item's own amount turned the other way, from its first due month in the what-if */
export interface PlanItemChangeLine {
  category: string;
  title: string;
  amount: number;
  frequency: ForecastItem["frequency"];
  interval_months: number | null;
  target_month: string;
  end_month: string | null;
  account_type: ForecastItem["account_type"];
  card_account_id: number | null | undefined;
}

// Undefined when it never comes due while the what-if runs, or its months hang on a start month it lacks (readers anchor those differently).
function firstDueMonth(item: LineFields, whatIf: WhatIfMonths): string | undefined {
  if (!item.target_month && (item.frequency === "once" || hasAnchorMonth(item))) return undefined;
  const from = item.target_month && item.target_month > whatIf.start_month ? item.target_month : whatIf.start_month;
  const interval = monthsBetweenOccurrences(item) ?? 1;
  const month = Array.from({ length: interval }, (_, i) => addMonths(from, i)).find((candidate) => itemOccursInMonth(item, candidate));
  return month && !(whatIf.end_month && month > whatIf.end_month) ? month : undefined;
}

/** The items as the plan runs them: a permanent cancellation ends one the month before it */
export function withPermanentEnds(items: readonly ForecastItem[], cancellations: readonly Pick<ForecastCancellation, "forecast_id" | "cancelled_month" | "is_permanent">[]): ForecastItem[] {
  const endsFrom = new Map<number, string>();
  cancellations
    .filter((c) => c.is_permanent)
    .forEach((c) => {
      const earlier = endsFrom.get(c.forecast_id);
      if (!earlier || c.cancelled_month < earlier) endsFrom.set(c.forecast_id, c.cancelled_month);
    });
  return items.map((item) => {
    const from = endsFrom.get(item.id);
    if (!from) return item;
    const end = addMonths(from, -1);
    return item.end_month && item.end_month < end ? item : { ...item, end_month: end };
  });
}

/** A category budget stands for a whole category's charges, which a line the other way can't set aside */
export const isCategoryBudget = (item: Pick<ForecastItem, "forecast_type">) => item.forecast_type === "category";

const changeable = (item: ForecastItem, whatIf: WhatIfMonths) =>
  !item.scenario_id && !isCategoryBudget(item) && item.amount !== 0 && firstDueMonth(item, whatIf) !== undefined;

const TITLES: Record<PlanItemChange, (label: string) => string> = {
  stop: (label) => `${label} stops`,
  amount: (label) => `${label} now`,
};

// A line is stored under the category's own spelling, so case and spacing don't tell lines apart.
const sameCategory = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const sameRepeat = (a: LineFields, b: LineFields) =>
  sameCategory(a.category, b.category) &&
  a.frequency === b.frequency &&
  (a.interval_months ?? null) === (b.interval_months ?? null) &&
  (a.end_month ?? null) === (b.end_month ?? null) &&
  (a.account_type ?? null) === (b.account_type ?? null) &&
  (a.card_account_id ?? null) === (b.card_account_id ?? null);

// Lines keep no link to the item they stop: one named for it, its own amount the other way from one of its months, stands for it.
const stops = (line: LineFields, item: LineFields) =>
  Object.values(TITLES).some((title) => line.title === title(planItemLabel(item))) &&
  sameRepeat(line, item) &&
  line.amount === -item.amount &&
  Boolean(line.target_month && itemOccursInMonth(item, line.target_month));

/** The items left once each of the what-if's lines has taken one it stops: first the item whose first month here it starts in, then any */
function notYetStopped<T extends LineFields>(items: readonly T[], lines: readonly LineFields[], whatIf: WhatIfMonths): T[] {
  const left = [...lines];
  const take = (item: T, fits: (line: LineFields) => boolean) => {
    const index = left.findIndex((line) => stops(line, item) && fits(line));
    if (index !== -1) left.splice(index, 1);
    return index !== -1;
  };
  const exact = new Set(items.filter((item) => take(item, (line) => line.target_month === firstDueMonth(item, whatIf))));
  return items.filter((item) => !exact.has(item) && !take(item, () => true));
}

/** Whether the what-if's lines already stop this item, shared out among the plan items just like it */
export function alreadyStopped(item: ForecastItem, plan: readonly ForecastItem[], lines: readonly LineFields[], whatIf: WhatIfMonths): boolean {
  const lookalikes = plan.filter(
    (other) => changeable(other, whatIf) && sameRepeat(other, item) && other.amount === item.amount && planItemLabel(other) === planItemLabel(item),
  );
  return !notYetStopped(lookalikes, lines, whatIf).some((other) => other.id === item.id);
}

/** The plan's own items, income and expenses, that come due while the what-if runs and it doesn't stop yet, by category then name (#2748) */
export function planItemChoices(items: readonly ForecastItem[], whatIf: WhatIfMonths, lines: readonly LineFields[] = []): WhatIfPlanItemChoice[] {
  const choices = items.filter((item) => changeable(item, whatIf));
  return notYetStopped(choices, lines, whatIf)
    .map((item) => ({
      id: item.id,
      label: planItemLabel(item),
      category: item.category,
      amount: item.amount,
      frequency: item.frequency,
      interval_months: item.interval_months ?? null,
      target_month: item.target_month ?? null,
      end_month: item.end_month ?? null,
    }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label));
}


/** The line that sets a plan item against the plan in a what-if; null when it never comes due there */
export function planItemChangeLine(item: ForecastItem, whatIf: WhatIfMonths, change: PlanItemChange): PlanItemChangeLine | null {
  const month = firstDueMonth(item, whatIf);
  if (month === undefined) return null;
  return {
    category: item.category,
    title: TITLES[change](planItemLabel(item)),
    amount: -item.amount,
    frequency: item.frequency,
    interval_months: item.interval_months ?? null,
    target_month: month,
    end_month: item.end_month ?? null,
    account_type: item.account_type,
    card_account_id: cardLinkOf(item),
  };
}

/** Changes to a new amount: the new line's fields, in the stopped line's months, its amount for the household to type */
export function planItemReplacement(item: ForecastItem, line: PlanItemChangeLine, scenarioId: number): PlanItemReplacement {
  return {
    scenario_id: scenarioId,
    category: line.category,
    title: `${planItemLabel(item)} at the new amount`,
    frequency: line.frequency,
    interval_months: line.interval_months,
    target_month: line.target_month,
    end_month: line.end_month,
    account_type: line.account_type ?? null,
    card_account_id: line.card_account_id ?? null,
    sign: item.amount < 0 ? -1 : 1,
  };
}
