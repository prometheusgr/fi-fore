import { COMING_UP_HORIZON_MONTHS, ForecastItem, MonthlyForecast, planItemLabel } from "../models/Forecast";
import { hasAnchorMonth } from "../utils/forecastApplicability";

export { COMING_UP_HORIZON_MONTHS };

// A bill worth a tenth of a regular month's plan is big enough to set money aside for.
export const COMING_UP_MIN_SHARE_OF_MONTH = 0.1;

// Two names explain a dip; more crowds the chart's caption.
export const CASH_DIP_ITEM_COUNT = 2;

// A quarter of a bucket is enough to tilt its share of the month on its own.
export const MIX_DRIVER_MIN_SHARE = 0.25;

export interface ComingUpItem {
  forecastId: number;
  month: string;
  label: string;
  category: string;
  /** Positive: the size of the charge. */
  amount: number;
  frequency: ForecastItem["frequency"];
  interval_months?: number | null;
  delayedFrom?: string;
}

export interface CashDipNote {
  month: string;
  items: ComingUpItem[];
}

export type BucketedItem = ComingUpItem & { bucket: string };

function isIrregular(item: ForecastItem): boolean {
  return item.frequency === "once" || hasAnchorMonth(item);
}

function toComingUpItem(item: ForecastItem, month: string): ComingUpItem {
  return {
    forecastId: item.id,
    month,
    label: planItemLabel(item),
    category: item.category,
    amount: Math.abs(item.amount),
    frequency: item.frequency,
    ...(item.interval_months ? { interval_months: item.interval_months } : {}),
    ...(item.delayed_from ? { delayedFrom: item.delayed_from } : {}),
  };
}

/** One month's non-monthly charges from its effective plan (delays and cancellations applied). */
export function irregularCharges(forecast: MonthlyForecast): ComingUpItem[] {
  return forecast.expenses.items
    .filter((item) => item.amount < 0 && isIrregular(item))
    .map((item) => toComingUpItem(item, forecast.month));
}

function averageMonthlySpend(forecasts: MonthlyForecast[]): number {
  if (forecasts.length === 0) return 0;
  const total = forecasts.reduce(
    (sum, forecast) =>
      sum +
      forecast.expenses.items
        .filter((item) => item.amount < 0 && !isIrregular(item))
        .reduce((monthSum, item) => monthSum - item.amount, 0),
    0,
  );
  return total / forecasts.length;
}

function largestFirst(a: ComingUpItem, b: ComingUpItem): number {
  return b.amount - a.amount || a.month.localeCompare(b.month);
}

/** Irregular charges across the months that are big next to a typical month's regular plan, largest first. */
export function selectComingUp(forecasts: MonthlyForecast[]): ComingUpItem[] {
  const threshold = averageMonthlySpend(forecasts) * COMING_UP_MIN_SHARE_OF_MONTH;
  return forecasts
    .flatMap(irregularCharges)
    .filter((item) => item.amount >= threshold)
    .sort(largestFirst);
}

/** A month whose plan nets negative, named by its largest coming-up charges. */
export function cashDipNotes(
  items: ComingUpItem[],
  monthlyNet: Record<string, number>,
): CashDipNote[] {
  return Object.keys(monthlyNet)
    .filter((month) => monthlyNet[month] < 0)
    .sort()
    .map((month) => ({
      month,
      items: items
        .filter((item) => item.month === month)
        .sort(largestFirst)
        .slice(0, CASH_DIP_ITEM_COUNT),
    }))
    .filter((note) => note.items.length > 0);
}

/** Items that make up a large share of their bucket's planned spend; totals are keyed by lower-case bucket name. */
export function bucketDrivers(
  items: BucketedItem[],
  bucketTotals: Record<string, number>,
): BucketedItem[] {
  return items.filter((item) => {
    const total = bucketTotals[item.bucket.toLowerCase()] ?? 0;
    return total > 0 && item.amount >= total * MIX_DRIVER_MIN_SHARE;
  });
}
