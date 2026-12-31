/** Seed for a new category budget on Days (docs/CATEGORY_FORECASTS_DAYS_SPEC.md › Configuration call-out) */

// One month is noisy; a year is too much to reason about.
export const BUDGET_SEED_LOOKBACK_MONTHS = 3;

// Budgets are monthly plans; other periods stay reachable in the modal and on the Forecast page.
export const DEFAULT_BUDGET_FREQUENCY = "monthly";

export type BudgetSeedSource = "this-month" | "average" | "none";

export interface BudgetSeed {
  amount: number | null;
  source: BudgetSeedSource;
}

function toCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Spending is positive; lookbackSpend is the total over BUDGET_SEED_LOOKBACK_MONTHS months. */
export function seedBudgetAmount(thisMonthSpend: number, lookbackSpend: number): BudgetSeed {
  const thisMonth = toCents(thisMonthSpend);
  if (thisMonth > 0) return { amount: thisMonth, source: "this-month" };
  const average = toCents(lookbackSpend / BUDGET_SEED_LOOKBACK_MONTHS);
  if (average > 0) return { amount: average, source: "average" };
  return { amount: null, source: "none" };
}
