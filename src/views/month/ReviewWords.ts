/** The month in review's words, shared by its page and Home's Last month card (#2631) */

import type { MonthHeadline, MonthReviewSummary } from "../../models/MonthReview";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { escapeHtml } from "../BaseView";
import { htmxLink } from "../components/MonthLensBar";
import { renderRowIcon } from "../components/RowIcons";
import { daysUrl } from "../days/DaysTabs";
import { whole } from "./monthLabels";

export function monthName(month: string): string {
  return formatMonthDisplay(month, "name");
}

function savedClause(rate: number | null): string {
  return rate === null ? "" : `, saved ${Math.round(rate)}%`;
}

export function headlineSentence(month: string, headline: MonthHeadline): string {
  const name = monthName(month);
  const spent = `spent ${whole(headline.spent)} of ${whole(headline.planSpent)} planned${savedClause(headline.savingsRate)}.`;
  if (headline.kind === "held") return `${name} held to plan: ${spent}`;
  if (headline.kind === "over") return `${name} ran ${whole(Math.round(headline.spent) - Math.round(headline.planSpent))} over plan: ${spent}`;
  if (headline.kind === "no-plan") return `${name} spent ${whole(headline.spent)} with nothing planned to spend${savedClause(headline.savingsRate)}.`;
  return `${name} has no money in or out to review.`;
}

export function reviewTitle(month: string): string {
  return `${monthName(month)} in review`;
}

/** "all checked in", or "being updated · N new to check in" while new charges wait in Check-in */
export function reviewStateWords(summary: Pick<MonthReviewSummary, "state" | "toCheckIn">): string {
  return summary.state === "checked-in" ? "all checked in" : `being updated · ${summary.toCheckIn} new to check in`;
}

export function renderReviewStateIcon(summary: Pick<MonthReviewSummary, "state">): string {
  return `<span class="review-state-icon${summary.state === "checked-in" ? "" : " is-updating"}" aria-hidden="true">${renderRowIcon(summary.state === "checked-in" ? "checkCircle" : "clock")}</span>`;
}

export function renderCheckInLink(month: string, testId: string): string {
  return htmxLink(daysUrl({ month, tab: "review" }), `data-testid="${testId}"`, `Check in ${escapeHtml(monthName(month))} ›`);
}
