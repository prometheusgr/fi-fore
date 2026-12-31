import type { MissedCharge, MonthReview, ReviewLine } from "../models/MonthReview";
import {
  REVIEW_CHANGE_MIN,
  REVIEW_LISTS,
  REVIEW_TOTALS,
  type LineChange,
  type ReviewDifference,
  type ReviewList,
  type ReviewSnapshot,
  type SnapshotLine,
  type TotalChange,
} from "../models/ReviewChanges";
import { roundMoney } from "../utils/moneyUtils";

const planLine = (line: ReviewLine): SnapshotLine => ({ name: line.category, amount: roundMoney(line.gap) });
const missedLine = (item: MissedCharge): SnapshotLine => ({ name: item.name, amount: roundMoney(item.amount), income: item.income });

/** The figures a later version of the review is compared against: its totals and each list's names and amounts */
export function reviewSnapshot(review: Pick<MonthReview, "actual" | "unplanned" | "over" | "under" | "missed">): ReviewSnapshot {
  return {
    moneyIn: roundMoney(review.actual?.moneyIn ?? 0),
    spent: roundMoney(review.actual?.spent ?? 0),
    saved: roundMoney(review.actual?.saved ?? 0),
    unplanned: roundMoney(review.unplanned.amount),
    over: review.over.map(planLine),
    under: review.under.map(planLine),
    missed: review.missed.map(missedLine),
  };
}

function totalChanges(before: ReviewSnapshot, after: ReviewSnapshot): TotalChange[] {
  return REVIEW_TOTALS.map((total) => ({ total, change: roundMoney(after[total] - before[total]) })).filter(
    (row) => Math.abs(row.change) >= REVIEW_CHANGE_MIN,
  );
}

// By name and count: two missed items of one name are two, so one of them arriving still shows.
function linesMissingFrom(list: ReviewList, from: SnapshotLine[], other: SnapshotLine[], entered: boolean): LineChange[] {
  const left = new Map<string, number>();
  for (const line of other) left.set(line.name, (left.get(line.name) ?? 0) + 1);
  return from
    .filter((line) => {
      const count = left.get(line.name) ?? 0;
      left.set(line.name, count - 1);
      return count <= 0;
    })
    .map((line) => ({ list, name: line.name, amount: line.amount, income: line.income === true, entered }));
}

function listChanges(list: ReviewList, before: SnapshotLine[], after: SnapshotLine[]): LineChange[] {
  return [...linesMissingFrom(list, before, after, false), ...linesMissingFrom(list, after, before, true)];
}

/** What moved between two versions: totals by a dollar or more, and lines that entered or left over plan, under plan or missed */
export function reviewChanges(before: ReviewSnapshot, after: ReviewSnapshot): ReviewDifference {
  return {
    totals: totalChanges(before, after),
    lines: REVIEW_LISTS.flatMap((list) => listChanges(list, before[list], after[list])),
  };
}

export function hasChanges(difference: ReviewDifference): boolean {
  return difference.totals.length > 0 || difference.lines.length > 0;
}
