/** MonthSelector - Navigation controls for reconciliation view */

import { getCurrentMonth, formatMonthDisplay, addMonths } from "../../../utils/dateUtils";

import { DEFAULT_ACCOUNT_TYPES } from "../../../models/Account";
/** Generates month selector with navigation controls */
export function generateMonthSelector(
  currentMonth: string,
  accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
): string {
  const prevMonth = addMonths(currentMonth, -1);
  const nextMonth = addMonths(currentMonth, 1);
  const displayMonth = formatMonthDisplay(currentMonth);

  // Build query string for account types
  const accountTypesQuery = accountTypes
    .map((t) => `accountTypes=${t}`)
    .join("&");
  const queryString = accountTypesQuery ? `?${accountTypesQuery}` : "";

  return `
    <div class="month-selector">
      <h2>Reconciliation: ${displayMonth}</h2>
      <div class="month-nav">
        <button class="btn-icon"
                hx-get="/api/reconciliation/${prevMonth}${queryString}"
                hx-target="#main"
                hx-swap="innerHTML"
                title="Previous Month">◀</button>
        <button class="btn-icon"
                hx-get="/api/reconciliation/${getCurrentMonth()}${queryString}"
                hx-target="#main"
                hx-swap="innerHTML"
                title="Current Month">●</button>
        <button class="btn-icon"
                hx-get="/api/reconciliation/${nextMonth}${queryString}"
                hx-target="#main"
                hx-swap="innerHTML"
                title="Next Month">▶</button>
        <a class="btn-summary" href="/api/month" hx-get="/api/month" hx-target="#main" hx-push-url="true">Trends</a>
      </div>
      <nav class="jump-to-nav">
        <a href="#summary-section" class="jump-to-link">Summary</a>
        <a href="#filter-section" class="jump-to-link">Filters</a>
        <a href="#needs-review-section" class="jump-to-link">Needs Review</a>
        <a href="#category-view-section" class="jump-to-link">Categories</a>
      </nav>
    </div>
  `;
}
