/** A checked-in month (#2630): the tick Trends puts on its column label, and the strip Check-in shows once last month is done */

import { escapeHtml } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { renderRowIcon } from "./RowIcons";
import { htmxLink } from "./MonthLensBar";

export function monthReviewUrl(month: string): string {
  return `/api/month/review?month=${month}`;
}

// The column's label keeps its link to Check-in; this second, smaller link opens the month's review (#2631).
export function renderReviewLink(month: string): string {
  const name = escapeHtml(formatMonthDisplay(month, "name"));
  return htmxLink(monthReviewUrl(month), `class="month-review-link" data-testid="month-review-link" aria-label="${name} in review"`, "Review ›");
}

// The tick shows before the label; a screen reader hears the label first, then ", checked in".
export function renderCheckedInLabel(label: string): string {
  return `<span class="checked-in-mark" aria-hidden="true">${renderRowIcon("checkCircle")}</span>${escapeHtml(label)}<span class="sr-only">, checked in</span>`;
}

export function renderCheckedInStrip(month: string | undefined): string {
  if (!month) return "";
  const name = escapeHtml(formatMonthDisplay(month, "name"));
  const review = htmxLink(monthReviewUrl(month), 'data-testid="checked-in-review-link"', `${name} in review ›`);
  return `<p class="checked-in-strip" data-testid="checked-in-strip">${renderRowIcon("checkCircle")}<span>${name} is all checked in.</span>${review}</p>`;
}

export function getCheckedInStyles(): string {
  return `
    .checked-in-mark { display: inline-flex; vertical-align: -2px; margin-right: var(--space-1); color: var(--accent); }
    .checked-in-mark .txn-row-svg, .checked-in-strip .txn-row-svg { flex: none; width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .checked-in-strip { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-3); padding: var(--space-2) var(--space-3); background: var(--accent-tint); border: 1px solid var(--accent-border); border-radius: var(--card-radius); color: var(--text); font-size: var(--text-sm); }
    .checked-in-strip .txn-row-svg { width: 16px; height: 16px; color: var(--accent); }
    .checked-in-strip a { margin-left: auto; color: var(--accent-hover); min-height: var(--target-min); display: inline-flex; align-items: center; }
    .month-review-link { display: inline-flex; align-items: center; min-height: var(--target-min); color: var(--accent-hover); font-size: var(--text-xs); font-weight: 400; }`;
}
