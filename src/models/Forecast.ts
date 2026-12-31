import type { PlannedCardPayment, ProjectedCardPayment } from "./CardPaymentPattern";

// The plan is the budget and the forecast in one (owner, 2026-11-29); the nav and the Plan items page say so (#2212).
export const PLAN_ITEMS_DESCRIPTION = "Your budget and forecast in one: what you expect to come in and go out.";

// Six months covers insurance and tax cycles and still reads at a glance.
export const COMING_UP_HORIZON_MONTHS = 6;

// Fewer reconciled months than this is noise, not a typical month.
export const TYPICAL_UNPLANNED_MIN_MONTHS = 3;

// A year covers the seasonal charges a shorter window misses.
export const TYPICAL_UNPLANNED_WINDOW_MONTHS = 12;

/** A future month's plan value plus the typical unplanned net once per month ahead (#1483) */
export function withTypicalUnplannedAt(plan: number, monthly: number, monthsAhead: number): number {
  return plan + monthly * monthsAhead;
}

export interface ForecastItem {
  id: number;
  category: string;
  amount: number; // Expected amount (positive for income, negative for expenses)
  frequency: "monthly" | "quarterly" | "yearly" | "once";
  forecast_type?: "transaction" | "category"; // Type of forecast: transaction-specific or category-level aggregate (default: transaction)
  account_type?: "cash" | "credit" | "investment"; // Which account type this forecast applies to (default: cash)
  target_month?: string; // Format: YYYY-MM (required for frequency='once')
  end_month?: string; // Format: YYYY-MM - optional end month for recurring forecasts (inclusive)
  interval_months?: number | null; // Monthly items only: repeats every N months from target_month (#1362)
  notes?: string; // Transaction matching text: what the bank's description contains (#2283)
  title?: string | null; // What the household calls it; lists fall back to notes (#2283)
  card_account_id?: number | null; // The card a cash item pays, standing in for its inferred payment (#1908)
  card_chosen?: number; // 1 once the household picked its card, None included; 0 leaves it to its words (#2731)
  scenario_id?: number; // Optional link to a scenario - allows categorizing forecasts and toggling them via scenarios
  scenario_name?: string; // Name of the linked scenario (for display purposes)
  delayed_from?: string; // YYYY-MM a recurring occurrence was delayed here from, on effective-plan items only
  created_at?: string;
  updated_at?: string;
}

// What create and update take; validated as one before it reaches the repository.
export interface ForecastInput {
  category: string;
  amount: number;
  frequency: string;
  notes?: string;
  title?: string | null;
  target_month?: string;
  scenario_id?: number;
  forecast_type?: string;
  account_type?: string;
  end_month?: string;
  interval_months?: number | null;
  card_account_id?: number | null;
}

/** The card a copy of this item carries: its card, null for a chosen None, undefined to leave it to its words (#2731) */
export function cardLinkOf(item: Pick<ForecastItem, "card_account_id" | "card_chosen">): number | null | undefined {
  if (item.card_account_id != null) return item.card_account_id;
  return item.card_chosen ? null : undefined;
}

// The plan form's fields as they stand, so Pays card opens on what a save would pay (#2731).
export type CardDraft = Partial<Pick<ForecastItem, "category" | "notes" | "account_type" | "amount">>;

export interface CardChoices {
  cards: Array<{ id: number; name: string }>;
  pays: number | null;
  paysEveryCard: boolean;
}

type PlanItemNaming = { title?: string | null; notes?: string | null; category: string };

/** A plan item's own name: its title, else its matching text, else "" (#2283). */
export function planItemTitle(item: Omit<PlanItemNaming, "category">): string {
  return item.title?.trim() || item.notes?.trim() || "";
}

/** How a plan item is named in lists: its title, else its matching text, else its category. */
export function planItemLabel(item: PlanItemNaming): string {
  return planItemTitle(item) || item.category;
}

/** A title as stored: blank is none. */
export function titleOf(title: string | null | undefined): string | null {
  return title?.trim() || null;
}

// One occurrence of a forecast: the month it was due, which differs from the month shown once delayed in (#447).
export interface ForecastOccurrence {
  forecastId: number;
  occurrenceMonth: string;
}

export interface MonthlyForecast {
  month: string; // Format: YYYY-MM
  income: ForecastSummary;
  expenses: ForecastSummary;
  netForecast: number;
}

export interface ForecastSummary {
  total: number;
  items: ForecastItem[];
}

export interface ForecastComparison {
  category: string;
  forecasted: number;
  actual: number;
  difference: number;
  percentDifference: number;
}

export interface CategoryMonthlyForecast {
  category: string;
  monthlyAmounts: { [month: string]: number }; // month in YYYY-MM format -> amount
}

export interface AccountProjection {
  accountId: number;
  accountName: string;
  accountType: string;
  currentBalance: number;
}

export interface ForecastDelay {
  id: number;
  forecast_id: number;
  from_month: string; // YYYY-MM format - the month the forecast was delayed from
  to_month: string; // YYYY-MM format - the month the forecast was delayed to
  reason?: string; // User's note explaining the delay
  created_at?: string;
  updated_at?: string;
}

export interface ForecastCancellation {
  id: number;
  forecast_id: number;
  cancelled_month: string; // YYYY-MM format - the first month of cancellation
  is_permanent: boolean; // If true, cancels all future months from cancelled_month onward
  reason?: string; // User's note explaining the cancellation
  created_at?: string;
  updated_at?: string;
}

// A stretch of plan per category, and the part of it on investment accounts, for the Savings move (#1835)
export interface CategoryPlan {
  all: { [category: string]: number };
  investment: { [category: string]: number };
}

// The budget rule's Savings categories, and the income ones whose investment-account plan is not a contribution leg (#1835)
export interface SavingsBuckets {
  savings: ReadonlySet<string>;
  income: ReadonlySet<string>;
}

export interface ForecastProjection {
  months: string[]; // Array of month strings in YYYY-MM format
  categoryForecasts: CategoryMonthlyForecast[]; // Income and expense categories
  accountProjections: AccountProjection[]; // today's balance per account
  monthlyNetForecast: { [month: string]: number }; // Net forecast (income - expenses) per month
  // The same nets per account type, so one type's plan never moves another's balance (#680)
  monthlyNetForecastByType: { [accountType: string]: { [month: string]: number } };
  leadNetByType?: { [accountType: string]: number }; // leadNet per account type
  leadNet: number; // plan net from this month up to the first month shown; 0 when it starts this month
  alreadyInToday?: { [accountType: string]: number }; // this month's plan already in today's balances (#1388)
  alreadyInTodayByCategory?: CategoryPlan; // the same per category, so a paid Savings move counts once (#1822)
  leadPlans?: CategoryPlan[]; // each lead month's plan, so the Savings move nets month by month (#1835)
  monthlyInvestmentByCategory?: { [month: string]: { [category: string]: number } };
  cardPayments?: ProjectedCardPayment[]; // inferred card payments, already in the cash and credit nets (#1865)
  plannedCardPayments?: PlannedCardPayment[]; // card payments the plan names, in place of the guess (#2471)
}

const SPLIT_KEPT_FIELDS = ["category", "frequency", "interval_months", "forecast_type", "account_type", "scenario_id", "notes", "title"] as const;

// A history line Change from split off: the line's own fields, ending before the line's new start.
export function isSplitFrom(history: ForecastItem, item: ForecastItem): boolean {
  if (history.id === item.id) return false;
  const same = SPLIT_KEPT_FIELDS.every((field) => (history[field] || null) === (item[field] || null));
  return same && !!history.end_month && !!item.target_month && history.end_month < item.target_month;
}
