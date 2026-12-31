import { DEFAULT_ACCOUNT_TYPES } from "../models/Account";
import type { MissedCharge, MonthEndBalanceGap, MonthReview, MonthReviewSummary, UnplannedCharges } from "../models/MonthReview";
import type { MonthCheckIn } from "../models/MonthState";
import type { ReviewChanges, ReviewSnapshot, StoredReviewSnapshot } from "../models/ReviewChanges";
import type { MonthReviewSnapshotRepository } from "../repositories/MonthReviewSnapshotRepository";
import type { TrendMonth, YearFigures } from "../models/MonthTrends";
import type { BankBalanceService } from "./BankBalanceService";
import type { MatchingService } from "./MatchingService";
import type { MonthStateService } from "./MonthStateService";
import type { MonthFigures, MonthTrendsService } from "./MonthTrendsService";
import type { ReconciliationService } from "./ReconciliationService";
import type { TypicalUnplannedService } from "./TypicalUnplannedService";
import { addMonths } from "../utils/dateUtils";
import { lastPaidDates } from "../utils/overduePlanItems";
import { missedCharges, monthHeadline, ratioRows, reviewLines, yearEffect } from "./monthReview";
import { hasChanges, reviewChanges, reviewSnapshot } from "./reviewChanges";

export interface MonthReviewDependencies {
  monthStateService: Pick<MonthStateService, "checkInOf">;
  monthTrendsService: Pick<MonthTrendsService, "getMonthFigures" | "getYearFigures">;
  typicalUnplannedService: Pick<TypicalUnplannedService, "getUnplannedCharges" | "getTypicalUnplanned">;
  reconciliationService: Pick<ReconciliationService, "getMonthlyReconciliation">;
  matchingService: Pick<MatchingService, "getPastCharges">;
  bankBalanceService: Pick<BankBalanceService, "getMonthEndGaps">;
  snapshots: Pick<MonthReviewSnapshotRepository, "get" | "has" | "keepFirst" | "replace">;
}

const ACCOUNT_TYPES = [...DEFAULT_ACCOUNT_TYPES];

const NO_CHARGES: UnplannedCharges = { count: 0, amount: 0 };

interface Picture {
  unplanned: UnplannedCharges;
  previousUnplanned: UnplannedCharges;
  typicalUnplanned: number | null;
  missed: MissedCharge[];
  year: YearFigures | null;
  balanceGaps: MonthEndBalanceGap[];
}

const NO_PICTURE: Picture = { unplanned: NO_CHARGES, previousUnplanned: NO_CHARGES, typicalUnplanned: null, missed: [], year: null, balanceGaps: [] };

function isEnded(checkIn: MonthCheckIn): boolean {
  return checkIn.state === "checked-in" || checkIn.state === "checking-in";
}

function summaryFrom(month: string, checkIn: MonthCheckIn, figures: MonthFigures): MonthReviewSummary {
  const current = figures.months.find((row) => row.month === month) as TrendMonth;
  return {
    month,
    state: checkIn.state,
    toCheckIn: checkIn.state === "checking-in" ? checkIn.toCheckIn : 0,
    actual: current.actual,
    plan: current.plan,
    headline: monthHeadline(current.actual, current.plan),
    overCount: reviewLines(figures.categories, month).over.length,
  };
}

// The latest rewrite's changes stay shown until the review changes again: they say how this version came to be.
function lastRewrite(kept: StoredReviewSnapshot): ReviewChanges | null {
  if (!kept.previous || !kept.previousTakenAt) return null;
  const difference = reviewChanges(kept.previous, kept.snapshot);
  return hasChanges(difference) ? { since: kept.previousTakenAt, ...difference } : null;
}

/** The month in review (#2631): one month's picture from its existing figures, worked out on read like its checked-in state */
export class MonthReviewService {
  constructor(private readonly deps: MonthReviewDependencies) {}

  /** Home's Last month card: the state, the headline and the money, without the lists */
  async summaryOf(month: string): Promise<MonthReviewSummary> {
    const [checkIn, figures] = await Promise.all([this.deps.monthStateService.checkInOf(month), this.deps.monthTrendsService.getMonthFigures([month])]);
    // Home is often where a month is first seen checked in: its first version is kept here, so a later rewrite has one to compare against.
    if (checkIn.state === "checked-in" && !(await this.deps.snapshots.has(month))) await this.reviewOf(month);
    return summaryFrom(month, checkIn, figures);
  }

  /** The whole review; a month not yet ended gets its summary and empty lists, since it has no review yet */
  async reviewOf(month: string): Promise<MonthReview> {
    const previousMonth = addMonths(month, -1);
    const [checkIn, figures] = await Promise.all([
      this.deps.monthStateService.checkInOf(month),
      this.deps.monthTrendsService.getMonthFigures([previousMonth, month]),
    ]);
    const summary = summaryFrom(month, checkIn, figures);
    const [previous, current] = figures.months;
    const picture = isEnded(checkIn) ? await this.pictureOf(month, previousMonth) : NO_PICTURE;
    const review: Omit<MonthReview, "changes"> = {
      ...summary,
      unplanned: picture.unplanned,
      typicalUnplanned: picture.typicalUnplanned,
      ratio: ratioRows(current, figures.lines),
      previous: { month: previousMonth, flows: previous.actual, unplanned: picture.previousUnplanned },
      ...reviewLines(figures.categories, month),
      missed: picture.missed,
      yearEffect: picture.year ? yearEffect(current.actual, current.plan, picture.year) : null,
      balanceGaps: picture.balanceGaps,
    };
    return { ...review, changes: checkIn.state === "checked-in" ? await this.changesOf(month, reviewSnapshot(review)) : null };
  }

  // Derived on read: the first checked-in read keeps the version, a read that finds it differs keeps the new one over it.
  private async changesOf(month: string, current: ReviewSnapshot, retry = true): Promise<ReviewChanges | null> {
    const kept = await this.deps.snapshots.get(month);
    if (!kept) {
      await this.deps.snapshots.keepFirst(month, current);
      return null;
    }
    const difference = reviewChanges(kept.snapshot, current);
    if (!hasChanges(difference)) return lastRewrite(kept);
    if (await this.deps.snapshots.replace(month, kept.stored, current)) return { since: kept.takenAt, ...difference };
    // Another read rewrote it first: answer from the version it kept.
    return retry ? this.changesOf(month, current, false) : { since: kept.takenAt, ...difference };
  }

  private async pictureOf(month: string, previousMonth: string): Promise<Picture> {
    const { monthTrendsService, typicalUnplannedService, bankBalanceService } = this.deps;
    const [unplanned, previousUnplanned, typical, missed, year, balanceGaps] = await Promise.all([
      this.unplannedOf(month),
      this.unplannedOf(previousMonth),
      typicalUnplannedService.getTypicalUnplanned(month, ACCOUNT_TYPES),
      this.missedIn(month),
      monthTrendsService.getYearFigures(Number(month.slice(0, 4))),
      bankBalanceService.getMonthEndGaps(month),
    ]);
    return { unplanned, previousUnplanned, typicalUnplanned: typical.monthly === null ? null : -typical.monthly, missed, year, balanceGaps };
  }

  private unplannedOf(month: string): Promise<UnplannedCharges> {
    return this.deps.typicalUnplannedService.getUnplannedCharges(month, ACCOUNT_TYPES);
  }

  private async missedIn(month: string): Promise<MissedCharge[]> {
    const reconciliation = await this.deps.reconciliationService.getMonthlyReconciliation(month, ACCOUNT_TYPES);
    const listed = { month, unmatched_forecasts: [...reconciliation.unmatched_forecasts, ...reconciliation.reviewed_forecasts] };
    return missedCharges(reconciliation, lastPaidDates(await this.deps.matchingService.getPastCharges(listed)));
  }
}
