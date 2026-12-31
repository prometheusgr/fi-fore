/** Where a month stands in the check-in (#2630): derived on read, never stored, so a new charge reopens it on its own */
export type MonthState = "empty" | "checking-in" | "checked-in" | "running" | "ahead";

export interface MonthReviewFacts {
  hasTransactions: boolean;
  reviewCount: number;
}

/** A month's state and what is left in it to check in; zero unless it has ended */
export interface MonthCheckIn {
  state: MonthState;
  toCheckIn: number;
}

/** This year's months so far: how many are checked in, and the month still running (null once the year has ended) */
export interface YearCheckIn {
  checkedIn: number;
  running: string | null;
}

export function monthState(month: string, thisMonth: string, facts: MonthReviewFacts): MonthState {
  if (month > thisMonth) return "ahead";
  if (month === thisMonth) return "running";
  if (!facts.hasTransactions) return "empty";
  return facts.reviewCount === 0 ? "checked-in" : "checking-in";
}
