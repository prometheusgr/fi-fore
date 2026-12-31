import { ForecastItem } from "../models/Forecast";
import { ForecastItemWithMatch } from "../models/Reconciliation";
import { EffectiveBucket } from "../models/Category";
import { EVERY_N_MONTHS, isCancelledInMonth, itemOccursInMonth, type PlanCancellation } from "../utils/forecastApplicability";
import { FALLBACK_BUCKET } from "./defaultCategoryBuckets";
import { isUncategorizedDeposit } from "../utils/CategoryClassificationUtils";

/** The Frequency filter's value for an item: the form's every-N choice, else its frequency */
export function frequencyFilterValue(item: Pick<ForecastItem, "frequency" | "interval_months">): string {
  return item.frequency === "monthly" && item.interval_months ? EVERY_N_MONTHS : item.frequency;
}

export type ForecastMonthStatus =
  | { kind: "matched"; date?: string; amount?: number }
  | { kind: "open"; delayedFrom?: string }
  | { kind: "reviewed" }
  | { kind: "delayed"; to: string }
  | { kind: "cancelled" }
  | { kind: "category" }
  | { kind: "upcoming" }
  | { kind: "not-due" };

function occurrenceStatus(row: ForecastItemWithMatch): ForecastMonthStatus {
  if (row.forecast_type === "category") return row.cancelled ? { kind: "cancelled" } : { kind: "category" };
  if (row.is_matched) return { kind: "matched", date: row.transaction_date, amount: row.actual_amount };
  if (row.delayed_to) return { kind: "delayed", to: row.delayed_to };
  if (row.cancelled) return { kind: "cancelled" };
  if (row.reviewed) return { kind: "reviewed" };
  return row.delayed_from ? { kind: "open", delayedFrom: row.delayed_from } : { kind: "open" };
}

function aheadStatus(item: ForecastItem, month: string, cancellations: PlanCancellation[]): ForecastMonthStatus {
  if (!itemOccursInMonth(item, month)) return { kind: "not-due" };
  return isCancelledInMonth(item, month, cancellations) ? { kind: "cancelled" } : { kind: "upcoming" };
}

// Each item's own occurrence wins over one delayed in; null rows means a future month with nothing to reconcile, where a skip still counts.
export function forecastMonthStatuses(
  items: ForecastItem[],
  month: string,
  rows: ForecastItemWithMatch[] | null,
  cancellations: PlanCancellation[] = [],
): Map<number, ForecastMonthStatus> {
  if (rows === null) return new Map(items.map((item) => [item.id, aheadStatus(item, month, cancellations)]));
  const statuses = new Map<number, ForecastMonthStatus>(items.map((item) => [item.id, { kind: "not-due" }]));
  const ownLast = [...rows].sort((a, b) => Number(!a.delayed_from) - Number(!b.delayed_from));
  ownLast.forEach((row) => statuses.set(row.forecast_id, occurrenceStatus(row)));
  return statuses;
}

// Same rule as the ratio: a spending category with no bucket of its own counts toward the fallback.
export function bucketGroupLabel(item: ForecastItem, effective: EffectiveBucket | undefined): string {
  const income = effective?.kind === "income" || isUncategorizedDeposit(item.category, item.amount);
  if (income || (!effective && item.amount > 0)) return "Income";
  return effective?.kind === "bucket" ? effective.name : FALLBACK_BUCKET;
}
