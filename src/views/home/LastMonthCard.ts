/** Home's Last month card (#2631): last month's headline and money, opening its month in review */

import type { MonthReviewSummary } from "../../models/MonthReview";
import { CELL_MARK_MIN } from "../../models/MonthTrends";
import { escapeHtml } from "../BaseView";
import { htmxLink } from "../components/MonthLensBar";
import { monthReviewUrl } from "../components/CheckedIn";
import { whole } from "../month/monthLabels";
import { headlineSentence, monthName, renderCheckInLink, renderReviewStateIcon, reviewStateWords, reviewTitle } from "../month/ReviewWords";

function renderMoney(summary: MonthReviewSummary): string {
  if (!summary.actual) return "";
  const fact = (label: string, amount: number) => `<div class="last-month-fact"><dt>${label}</dt><dd>${escapeHtml(whole(amount))}</dd></div>`;
  return `<dl class="last-month-facts">${fact("In", summary.actual.moneyIn)}${fact("Spent", summary.actual.spent)}${fact("Saved", summary.actual.saved)}</dl>`;
}

function overWords(count: number): string {
  if (count === 0) return `No line ${whole(CELL_MARK_MIN)} or more over plan`;
  return `${count} ${count === 1 ? "line" : "lines"} over plan`;
}

function renderLinks(summary: MonthReviewSummary): string {
  const review = htmxLink(monthReviewUrl(summary.month), 'data-testid="home-last-month-review"', `${escapeHtml(reviewTitle(summary.month))} ›`);
  const checkIn = summary.state === "checked-in" ? "" : `${renderCheckInLink(summary.month, "home-last-month-check-in")} · `;
  return `<p class="home-card-link">${checkIn}${review}</p>`;
}

/** Shown once last month has ended with something in it: checked in, or back in review and being updated */
export function renderLastMonthCard(summary: MonthReviewSummary): string {
  if (summary.state !== "checked-in" && summary.state !== "checking-in") return "";
  return `<section class="home-card home-last-month" data-testid="home-last-month" aria-labelledby="home-last-month-heading">
      <h3 id="home-last-month-heading">${escapeHtml(reviewTitle(summary.month))}</h3>
      <p class="last-month-state" data-testid="home-last-month-state">${renderReviewStateIcon(summary)}<span>${escapeHtml(reviewStateWords(summary))}</span></p>
      <p class="last-month-headline">${escapeHtml(headlineSentence(summary.month, summary.headline))}</p>
      ${renderMoney(summary)}
      <p class="last-month-over">${escapeHtml(overWords(summary.overCount))} in ${escapeHtml(monthName(summary.month))}</p>
      ${renderLinks(summary)}
    </section>`;
}

export function getLastMonthCardStyles(): string {
  return `
    .last-month-state { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-1); color: var(--text-muted); font-size: var(--text-sm); }
    .last-month-state .review-state-icon { display: inline-flex; color: var(--accent); }
    .last-month-state .review-state-icon.is-updating { color: var(--attention); }
    .last-month-state .txn-row-svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .last-month-headline { margin: 0 0 var(--space-2); color: var(--text); font-weight: 600; }
    .last-month-facts { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin: 0 0 var(--space-2); }
    .last-month-fact dt { color: var(--text-muted); font-size: var(--text-xs); }
    .last-month-fact dd { margin: 0; font-weight: 700; }
    .last-month-over { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }`;
}
