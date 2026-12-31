import {
  CategoryForecastAggregation,
  ForecastItemWithMatch,
  isDelayedOrCancelled,
  MAX_OFF_AMOUNT_PERCENT,
  MIN_OFF_AMOUNT_PERCENT,
  MonthlyReconciliation,
} from "../models/Reconciliation";
import { UserPreferenceService } from "./UserPreferenceService";
import { HouseholdClockService } from "./HouseholdClockService";
import { ValidationError } from "../errors/AppError";
import { planItemLabel } from "../models/Forecast";

export const OFF_AMOUNT_PERCENT_KEY = "surprise_off_amount_percent";
export const DEFAULT_OFF_AMOUNT_PERCENT = 10;
export { MIN_OFF_AMOUNT_PERCENT, MAX_OFF_AMOUNT_PERCENT };

export interface OffAmountSurprise {
  kind: "off-amount";
  label: string;
  amount: number;
  forecastId: number;
  delayedFrom?: string;
  /** Actual size minus planned size: positive is above plan, whichever way the money flows. */
  difference: number;
  planned?: number;
  category?: string;
  // The matched charge's facts; a category budget has none.
  date?: string;
  description?: string;
  account?: string;
}

type OffAmountSource = Pick<MonthlyReconciliation, "month" | "forecast_items"> &
  Partial<Pick<MonthlyReconciliation, "category_forecast_aggregations">>;

const toCents = (n: number) => Math.round(n * 100);

function matchedFacts(f: ForecastItemWithMatch): Pick<OffAmountSurprise, "date" | "description" | "account"> {
  const facts = { date: f.transaction_date, description: f.transaction_description, account: f.transaction_account };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value));
}

function offAmount(f: ForecastItemWithMatch, actual: number, differenceCents: number): OffAmountSurprise {
  return {
    kind: "off-amount",
    label: planItemLabel(f),
    amount: actual,
    forecastId: f.forecast_id,
    ...(f.delayed_from ? { delayedFrom: f.delayed_from } : {}),
    difference: differenceCents / 100,
    planned: f.forecasted_amount,
    category: f.category,
    ...matchedFacts(f),
  };
}

// Whole cents on both sides: float division puts exact-threshold amounts just over it.
function exceedsThreshold(differenceCents: number, plannedCents: number, percent: number): boolean {
  return Math.abs(differenceCents) * 100 > percent * Math.abs(plannedCents);
}

function matchedOffAmount(f: ForecastItemWithMatch, percent: number): OffAmountSurprise[] {
  if (!f.is_matched || f.reviewed || f.forecast_type === "category") return [];
  if (f.forecasted_amount === 0 || f.actual_amount === undefined) return [];
  // Signed in the plan's direction, so a refund against an expense plan reads below it.
  const differenceCents = (toCents(f.actual_amount) - toCents(f.forecasted_amount)) * Math.sign(f.forecasted_amount);
  if (!exceedsThreshold(differenceCents, toCents(f.forecasted_amount), percent)) return [];
  return [offAmount(f, f.actual_amount, differenceCents)];
}

// Delayed, cancelled or unspent budgets are no surprise; an open month's total still runs, so only above plan is off (#2310).
function budgetOffAmount(a: CategoryForecastAggregation, percent: number, monthOpen: boolean): OffAmountSurprise[] {
  const f = a.forecast;
  if (f.reviewed || isDelayedOrCancelled(f) || f.forecasted_amount === 0 || a.transactionCount === 0) return [];
  const differenceCents = (toCents(a.actualTotal) - toCents(f.forecasted_amount)) * Math.sign(f.forecasted_amount);
  if (monthOpen && differenceCents < 0) return [];
  if (!exceedsThreshold(differenceCents, toCents(f.forecasted_amount), percent)) return [];
  return [offAmount(f, a.actualTotal, differenceCents)];
}

/** Matched charges and category budgets more than the threshold away from their plan, largest first. `currentMonth` is the household's (YYYY-MM). */
export function findOffAmount(source: OffAmountSource, percent: number, currentMonth: string): OffAmountSurprise[] {
  const monthOpen = source.month >= currentMonth;
  return [
    ...source.forecast_items.flatMap((f) => matchedOffAmount(f, percent)),
    ...(source.category_forecast_aggregations ?? []).flatMap((a) => budgetOffAmount(a, percent, monthOpen)),
  ].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

function isValidPercent(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_OFF_AMOUNT_PERCENT && value <= MAX_OFF_AMOUNT_PERCENT;
}

export class SurpriseService {
  constructor(
    private preferences: UserPreferenceService,
    private householdClock: HouseholdClockService,
  ) {}

  async getOffAmountPercent(): Promise<number> {
    const stored = Number(await this.preferences.getPreference(OFF_AMOUNT_PERCENT_KEY));
    return isValidPercent(stored) ? stored : DEFAULT_OFF_AMOUNT_PERCENT;
  }

  async setOffAmountPercent(value: number): Promise<void> {
    if (!isValidPercent(value)) {
      throw new ValidationError(
        `Off-amount threshold must be a whole number from ${MIN_OFF_AMOUNT_PERCENT} to ${MAX_OFF_AMOUNT_PERCENT}`,
      );
    }
    await this.preferences.setPreference(OFF_AMOUNT_PERCENT_KEY, String(value));
  }

  async getOffAmount(source: OffAmountSource): Promise<OffAmountSurprise[]> {
    const [percent, currentMonth] = await Promise.all([this.getOffAmountPercent(), this.householdClock.currentMonth()]);
    return findOffAmount(source, percent, currentMonth);
  }
}
