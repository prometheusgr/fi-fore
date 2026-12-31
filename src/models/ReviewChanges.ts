/** What changed in a month in review since its last version (#2633): the snapshot kept once it is checked in, and the difference */

// Under a dollar either way reads as no change, as the review's whole-dollar figures show it.
export const REVIEW_CHANGE_MIN = 1;

export interface SnapshotLine {
  name: string;
  // Positive: a line's gap from plan, or a missed item's amount.
  amount: number;
  income?: boolean;
}

export interface ReviewSnapshot {
  moneyIn: number;
  spent: number;
  saved: number;
  // Spent on unplanned charges.
  unplanned: number;
  over: SnapshotLine[];
  under: SnapshotLine[];
  missed: SnapshotLine[];
}

export const REVIEW_TOTALS = ["moneyIn", "spent", "saved", "unplanned"] as const;
export type ReviewTotal = (typeof REVIEW_TOTALS)[number];

export const REVIEW_LISTS = ["missed", "over", "under"] as const;
export type ReviewList = (typeof REVIEW_LISTS)[number];

export interface TotalChange {
  total: ReviewTotal;
  // Signed: now less then.
  change: number;
}

export interface LineChange {
  list: ReviewList;
  name: string;
  // Its amount in the version it is listed in: the new one when it entered, the old one when it left.
  amount: number;
  income: boolean;
  entered: boolean;
}

export interface ReviewDifference {
  totals: TotalChange[];
  lines: LineChange[];
}

export interface ReviewChanges extends ReviewDifference {
  // When the version compared against was kept: a stored UTC timestamp.
  since: string;
}

/** A month's kept versions: the latest, and the one before it while there is one */
export interface StoredReviewSnapshot {
  month: string;
  snapshot: ReviewSnapshot;
  takenAt: string;
  previous: ReviewSnapshot | null;
  previousTakenAt: string | null;
}
