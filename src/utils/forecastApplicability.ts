type ApplicabilityFields = {
  frequency: string;
  interval_months?: number | null;
  target_month?: string | null;
  end_month?: string | null;
};

type FrequencyFields = Pick<ApplicabilityFields, "frequency" | "interval_months">;

// Biennial bills (car registration) are the longest common repeat; 1 month is plain Monthly.
export const MIN_INTERVAL_MONTHS = 2;
export const MAX_INTERVAL_MONTHS = 24;
// The form value for "every N months"; stored as monthly plus interval_months.
export const EVERY_N_MONTHS = "every_n_months";

const FREQUENCY_INTERVALS: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Months between a recurring item's occurrences; null for one-time or unknown frequencies */
export function monthsBetweenOccurrences(item: FrequencyFields): number | null {
  if (item.frequency === "monthly" && item.interval_months) return item.interval_months;
  return FREQUENCY_INTERVALS[item.frequency] ?? null;
}

/** Recurs less than monthly, so its anchor month decides where it lands */
export function hasAnchorMonth(item: FrequencyFields): boolean {
  const interval = monthsBetweenOccurrences(item);
  return interval !== null && interval > 1;
}

/** How the Month and Forecast pages name an item's frequency */
export function frequencyLabel(item: FrequencyFields): string {
  if (item.frequency === "monthly" && item.interval_months) return `every ${item.interval_months} months`;
  return item.frequency;
}

function monthsApart(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}

/** Whether a plan item applies to a month */
export function forecastAppliesToMonth(
  item: ApplicabilityFields,
  month: string,
  scenarioStartMonth: string,
  scenarioEndMonth?: string | null
): boolean {
  if (month < scenarioStartMonth) return false;
  if (scenarioEndMonth && month > scenarioEndMonth) return false;
  if (item.end_month && month > item.end_month) return false;

  const targetMonth = item.target_month || scenarioStartMonth;
  if (item.frequency === "once") return targetMonth === month;
  if (month < targetMonth) return false;

  const interval = monthsBetweenOccurrences(item);
  return interval !== null && monthsApart(targetMonth, month) % interval === 0;
}

/** Occurrence by the item's own dates only; no target_month means it always applied */
export function itemOccursInMonth(item: ApplicabilityFields, month: string): boolean {
  return forecastAppliesToMonth(item, month, item.target_month || "2000-01");
}

const MONTH_NUMBERS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

/** How many times an item occurs in a calendar year, inside a scenario range */
export function occurrencesInYear(
  item: ApplicabilityFields,
  year: number,
  scenarioStartMonth: string,
  scenarioEndMonth?: string | null
): number {
  return MONTH_NUMBERS.filter((mm) =>
    forecastAppliesToMonth(item, `${year}-${mm}`, scenarioStartMonth, scenarioEndMonth)
  ).length;
}

/** Occurrences in a full year, for annualizing an amount */
export function occurrencesPerYear(item: FrequencyFields): number {
  const interval = monthsBetweenOccurrences(item);
  return interval === null ? 1 : 12 / interval;
}

/** The scenario range an item is bound to, or its own start when it has none */
export function planItemRange(item: {
  target_month?: string | null;
  scenario_id?: number | null;
  scenario_start_month?: string | null;
  scenario_end_month?: string | null;
}): { startMonth: string; endMonth: string | null } {
  if (item.scenario_id && item.scenario_start_month) {
    return {
      startMonth: item.scenario_start_month,
      endMonth: item.scenario_end_month || null,
    };
  }
  return { startMonth: item.target_month || "2000-01", endMonth: null };
}

type PlanChangeItem = {
  id: number;
  frequency: string;
};

export type PlanDelay = {
  forecast_id: number;
  from_month: string;
  to_month: string;
};

export type PlanCancellation = {
  forecast_id: number;
  cancelled_month: string;
  is_permanent: boolean | number;
};

export type PlanChanges = {
  delays?: PlanDelay[];
  cancellations?: PlanCancellation[];
  pinned?: Set<string>;
};

export function pinKey(forecastId: number, fromMonth: string): string {
  return `${forecastId}|${fromMonth}`;
}

export function delayedInPinKey(
  forecastId: number,
  fromMonth: string,
  toMonth: string
): string {
  return `${forecastId}|${fromMonth}|${toMonth}`;
}

export function pinnedKeys(
  rows: Array<{ forecast_id: number; month: string; occurrence_month: string }>
): Set<string> {
  return new Set(
    rows.map((row) =>
      row.occurrence_month === row.month
        ? pinKey(row.forecast_id, row.month)
        : delayedInPinKey(row.forecast_id, row.occurrence_month, row.month)
    )
  );
}

/** A cancelled delayed-in occurrence matched in the month it was delayed into stays planned there (#1136). */
function isDelayedInPinned(
  delay: PlanDelay,
  pinned: Set<string>
): boolean {
  return pinned.has(delayedInPinKey(delay.forecast_id, delay.from_month, delay.to_month));
}

/** A cancelled occurrence counts in no month, permanently from its own month on, unless a match pins it there (#1062). */
export function isCancelledInMonth(
  item: PlanChangeItem,
  month: string,
  cancellations: PlanCancellation[] = [],
  pinned: Set<string> = new Set()
): boolean {
  if (pinned.has(pinKey(item.id, month))) return false;
  return cancellations.some(
    (cancellation) =>
      cancellation.forecast_id === item.id &&
      (cancellation.cancelled_month === month ||
        (!!cancellation.is_permanent && cancellation.cancelled_month <= month))
  );
}

/** A recurring occurrence delayed out of a month leaves it unless a match pins it there (#447). One-time items move their target month instead. */
export function isDelayedAwayFromMonth(
  item: PlanChangeItem,
  month: string,
  delays: PlanDelay[] = [],
  pinned: Set<string> = new Set()
): boolean {
  if (item.frequency === "once" || pinned.has(pinKey(item.id, month))) return false;
  return delays.some(
    (delay) => delay.forecast_id === item.id && delay.from_month === month
  );
}

/** How many times an item was delayed into a month, skipping delays cancelled or matched where they left. */
function delayedInCount(
  item: PlanChangeItem,
  month: string,
  { delays = [], cancellations = [], pinned = new Set() }: PlanChanges
): number {
  if (item.frequency === "once") return 0;
  return delays.filter(
    (delay) =>
      delay.forecast_id === item.id &&
      delay.to_month === month &&
      (!isCancelledInMonth(item, delay.from_month, cancellations) ||
        isDelayedInPinned(delay, pinned)) &&
      !pinned.has(pinKey(item.id, delay.from_month))
  ).length;
}

// Own occurrence plus one per delay into the month: the one rule for the forecast views and the plan ratio (#641).
export function planOccurrencesInMonth(
  item: PlanChangeItem,
  month: string,
  scenarioStartMonth: string,
  scenarioEndMonth: string | null | undefined,
  changes: PlanChanges = {}
): number {
  const own =
    forecastAppliesToMonth(item, month, scenarioStartMonth, scenarioEndMonth) &&
    !isCancelledInMonth(item, month, changes.cancellations, changes.pinned) &&
    !isDelayedAwayFromMonth(item, month, changes.delays, changes.pinned)
      ? 1
      : 0;

  return own + delayedInCount(item, month, changes);
}
