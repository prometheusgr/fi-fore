import { AccountType } from "../models/Account";
import { getCurrentMonth } from "../utils/dateUtils";
import type { ForecastProjection, SavingsBuckets, CategoryPlan } from "../models/Forecast";

export interface ExpectedNetWorthMonth {
  month: string;
  netWorth: number;
  cash: number;
  credit: number;
  investment: number;
}

export interface ExpectedNetWorth {
  today: number;
  start: number; // what the first month shown builds on: today plus any lead months, less this month's paid plan
  months: ExpectedNetWorthMonth[];
}

function currentBalanceOf(projection: ForecastProjection, type: AccountType): number {
  return projection.accountProjections
    .filter((account) => account.accountType === type)
    .reduce((sum, account) => sum + account.currentBalance, 0);
}

// The months add this month's whole plan, so what of it is already in today's balances comes off the start once.
export function alreadyInTodayTotal(projection: ForecastProjection): number {
  return Object.values(projection.alreadyInToday ?? {}).reduce((sum, amount) => sum + amount, 0);
}

export function categoryPlanOf(projection: ForecastProjection, month: string): CategoryPlan {
  return {
    all: Object.fromEntries(projection.categoryForecasts.map((c) => [c.category, c.monthlyAmounts[month] ?? 0])),
    investment: projection.monthlyInvestmentByCategory?.[month] ?? {},
  };
}

export const NO_SAVINGS_BUCKETS: SavingsBuckets = { savings: new Set(), income: new Set() };

// The planned outflow moving into investments, and the part of it whose investment leg the plan books itself
export interface SavingsSplit {
  moved: number;
  paired: number;
  kept: number; // the part whose other leg is a cash-account inflow: it stays in cash (#1841)
  loose: number; // investment-account inflow outside income that no Savings outflow pairs with (#1848)
}

// What is left once each category pairs its own cash and investment sides: Savings outflow, investment leg, and the Savings part paired.
interface SavingsLegs {
  out: number;
  leg: number;
  cashLeg: number;
  selfPaired: number;
}

function savingsLegs(plan: CategoryPlan, buckets: SavingsBuckets): SavingsLegs {
  const legs: SavingsLegs = { out: 0, leg: 0, cashLeg: 0, selfPaired: 0 };
  for (const category of new Set([...Object.keys(plan.all), ...Object.keys(plan.investment)])) {
    const investment = plan.investment[category] ?? 0;
    const leaving = Math.max(0, investment - (plan.all[category] ?? 0)) + Math.max(0, -investment);
    const arriving = Math.max(0, investment);
    const self = Math.min(leaving, arriving);
    if (buckets.savings.has(category)) {
      legs.out += leaving - self;
      legs.selfPaired += self;
    }
    if (!buckets.income.has(category)) {
      legs.leg += arriving - self;
      if (!buckets.savings.has(category)) legs.cashLeg += Math.max(0, (plan.all[category] ?? 0) - investment);
    }
  }
  return legs;
}

// What earlier months left unpaired: outflow already moved into investments, and leg left over beside an outflow (#1840).
interface PendingLegs {
  owed: number;
  credit: number;
}

const NOTHING_PENDING: PendingLegs = { owed: 0, credit: 0 };

// carry: investment leg left over from what is already paid (negative when a paid cash leg still waits for its leg).
function pairMonth(legs: SavingsLegs, carry = 0, pending = NOTHING_PENDING): { split: SavingsSplit; pending: PendingLegs } {
  const out = legs.out + pending.owed;
  const leg = Math.max(0, legs.leg + legs.cashLeg + carry) + pending.credit;
  const cross = Math.min(out, leg);
  const invested = Math.min(cross, Math.max(0, legs.leg));
  const kept = Math.min(cross - invested, legs.cashLeg);
  const split = { moved: legs.out - cross, paired: legs.selfPaired + invested, kept, loose: Math.max(0, legs.leg - invested) };
  return { split, pending: { owed: out - cross, credit: legs.out > 0 ? leg - cross : 0 } };
}

function pairLegs(legs: SavingsLegs, carry = 0): SavingsSplit {
  return pairMonth(legs, carry).split;
}

// Savings outflows go to investments (#1822); an investment-account inflow outside income is their other leg (#1835).
export function savingsSplit(plan: CategoryPlan, buckets: SavingsBuckets): SavingsSplit {
  return pairLegs(savingsLegs(plan, buckets));
}

/** Each month's split in order, carrying what a month leaves unpaired into the next, so the months add up to the run paired at once (#2333) */
export function savingsSplitsByMonth(plans: CategoryPlan[], buckets: SavingsBuckets): SavingsSplit[] {
  let pending = NOTHING_PENDING;
  return plans.map((plan) => {
    const month = pairMonth(savingsLegs(plan, buckets), 0, pending);
    pending = month.pending;
    return month.split;
  });
}

// What the plan adds to a base plan's split, so a scenario's leg pairs with the base's outflow and the other way round.
export function savingsSplitAdded(base: CategoryPlan, added: CategoryPlan, buckets: SavingsBuckets): SavingsSplit {
  const before = savingsSplit(base, buckets);
  const after = savingsSplit(addPlans(base, added, 1), buckets);
  return { moved: after.moved - before.moved, paired: after.paired - before.paired, kept: after.kept - before.kept, loose: after.loose - before.loose };
}

function addAmounts(a: { [category: string]: number }, b: { [category: string]: number }, sign: number) {
  const sum: { [category: string]: number } = { ...a };
  for (const [category, amount] of Object.entries(b)) sum[category] = (sum[category] ?? 0) + sign * amount;
  return sum;
}

function addPlans(a: CategoryPlan, b: CategoryPlan, sign: number): CategoryPlan {
  return { all: addAmounts(a.all, b.all, sign), investment: addAmounts(a.investment, b.investment, sign) };
}

// This month's move on what is still to come, pairing with what of the paid part's leg is left over.
function pairStillToCome(plan: CategoryPlan, already: CategoryPlan, buckets: SavingsBuckets, pending: PendingLegs) {
  const paid = savingsLegs(already, buckets);
  return pairMonth(savingsLegs(addPlans(plan, already, -1), buckets), paid.leg - paid.out, pending);
}

function savingsMovedFromToday(projection: ForecastProjection, buckets: SavingsBuckets): number[] {
  const plans = [
    ...(projection.leadPlans ?? []),
    ...projection.months.map((month) => categoryPlanOf(projection, month)),
  ];
  const already = projection.alreadyInTodayByCategory;
  const current = projection.leadPlans?.length ? 0 : projection.months.indexOf(getCurrentMonth());
  let pending = NOTHING_PENDING;
  return plans.map((plan, index) => {
    const month =
      index === current && already
        ? pairStillToCome(plan, already, buckets, pending)
        : pairMonth(savingsLegs(plan, buckets), 0, pending);
    pending = month.pending;
    return month.split.moved;
  });
}

/** Today's balances plus each month's plan net, summed as Months › Cash's Projected Totals; planned Savings moves cash into investment */
export function expectedNetWorthByMonth(
  projection: ForecastProjection,
  buckets: SavingsBuckets = NO_SAVINGS_BUCKETS,
): ExpectedNetWorth {
  const today = projection.accountProjections.reduce((sum, account) => sum + account.currentBalance, 0);
  const byType = projection.monthlyNetForecastByType;
  const already = projection.alreadyInToday ?? {};
  const lead = projection.leadPlans?.length ?? 0;
  const moved = savingsMovedFromToday(projection, buckets);
  const leadMoved = moved.slice(0, lead).reduce((sum, amount) => sum + amount, 0);
  const start = today + projection.leadNet + leadMoved - alreadyInTodayTotal(projection);
  let netWorth = start;
  let credit = currentBalanceOf(projection, AccountType.CREDIT) - (already[AccountType.CREDIT] ?? 0);
  let investment =
    currentBalanceOf(projection, AccountType.INVESTMENT) - (already[AccountType.INVESTMENT] ?? 0) + leadMoved;
  const months = projection.months.map((month, index) => {
    netWorth += (projection.monthlyNetForecast[month] || 0) + moved[lead + index];
    credit += byType[AccountType.CREDIT]?.[month] || 0;
    investment += (byType[AccountType.INVESTMENT]?.[month] || 0) + moved[lead + index];
    return { month, netWorth, cash: netWorth - credit - investment, credit, investment };
  });
  return { today, start, months };
}
