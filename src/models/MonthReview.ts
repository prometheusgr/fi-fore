import type { MonthState } from "./MonthState";
import type { MoneyFlows } from "./MonthTrends";
import type { ReviewChanges } from "./ReviewChanges";

/** The month in review (#2631): one month's picture, assembled on read from its figures; only a snapshot is kept, for what changed (#2633) */

// held: spent at or under the plan; over: spent past it; no-plan: nothing planned to spend; no-figures: no budget rule or no money in or out.
export type MonthVerdict = "held" | "over" | "no-plan" | "no-figures";

export interface MonthHeadline {
  kind: MonthVerdict;
  spent: number;
  planSpent: number;
  // Saved as a percent of money in; null with no money in.
  savingsRate: number | null;
}

export interface UnplannedCharges {
  count: number;
  // Spent on them, as a positive amount.
  amount: number;
}

/** A Needs or Wants category off its plan by CELL_MARK_MIN or more; unplanned when the month planned nothing for it */
export interface ReviewLine {
  category: string;
  bucket: string;
  actual: number;
  plan: number;
  // Unsigned: over lists actual past plan, under the plan left unspent.
  gap: number;
  unplanned: boolean;
}

/** A plan item the ended month never saw: a charge, or money in (PRODUCT.md, owner, 21 December 2026) */
export interface MissedCharge {
  name: string;
  category: string;
  // YYYY-MM-DD from its last charge's day, else null; `month` is then all that is known.
  due: string | null;
  month: string;
  // Positive: what the plan expected to go out, or for income to come in.
  amount: number;
  income: boolean;
}

export interface RatioRow {
  bucket: string;
  colorCode?: string;
  // Percents of money in; null with none.
  actual: number | null;
  plan: number | null;
  target: number;
}

export interface PreviousMonth {
  month: string;
  flows: MoneyFlows | null;
  unplanned: UnplannedCharges;
}

/** What the month did to the year: its saved against its plan moves the year's saved by the same amount */
export interface YearEffect {
  year: number;
  // The month's saved less its planned saved.
  change: number;
  yearSaved: number;
  yearPlanSaved: number;
}

/** An account whose balance at the month's end differs from what its bank reported on that day */
export interface MonthEndBalanceGap {
  accountName: string;
  // Unsigned dollars; bankLower says which way.
  difference: number;
  bankLower: boolean;
  balanceDate: string;
}

/** Home's Last month card: enough to say how the month went without the whole review */
export interface MonthReviewSummary {
  month: string;
  state: MonthState;
  // Left to check in, while the month is back in review.
  toCheckIn: number;
  actual: MoneyFlows | null;
  plan: MoneyFlows;
  headline: MonthHeadline;
  overCount: number;
}

export interface MonthReview extends MonthReviewSummary {
  unplanned: UnplannedCharges;
  // A month's typical unplanned spend over the months before it; null without enough history.
  typicalUnplanned: number | null;
  ratio: RatioRow[];
  previous: PreviousMonth;
  over: ReviewLine[];
  under: ReviewLine[];
  missed: MissedCharge[];
  yearEffect: YearEffect | null;
  balanceGaps: MonthEndBalanceGap[];
  // Since the version before, once the month is checked in again (#2633); null the first time and while checking in.
  changes: ReviewChanges | null;
}
