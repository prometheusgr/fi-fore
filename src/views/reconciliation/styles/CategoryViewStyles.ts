/** Styles for the Categories section (CategoryViewSection) */

// Matches the nav breakpoint so the bottom nav, card rows and stacked categories switch together.
const PHONE_MAX_WIDTH = "767.98px";

export function getCategoryViewStyles(): string {
  return `
  <style>
    .category-view-table {
      table-layout: auto;
    }

    /* Opt out of the shared all-right-aligned rule (#310): text left, money right. */
    .category-view-table th,
    .category-view-table td {
      text-align: left;
      min-width: 0;
      padding: 6px 10px;
      vertical-align: top;
    }

    .category-view-table .amount {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .category-view-table tbody tr:nth-child(even) {
      background: none;
    }

    .category-income-table {
      margin-top: var(--space-5);
    }

    .category-group-caption {
      caption-side: top;
      text-align: left;
      padding: 0 10px var(--space-2);
      font-size: var(--text-lg);
      font-weight: 600;
      color: var(--text-strong);
    }

    .category-cell {
      padding-left: calc(10px + var(--depth, 0) * 20px) !important;
    }

    .category-detail-row > td,
    .category-budget-row > td,
    .category-notes-row > td {
      padding-left: calc(10px + var(--depth, 0) * 20px);
      background: var(--bg-color);
    }

    /* One line until clicked (spec); the editor's pre-wrap would render its template indentation. */
    .category-notes-row .category-notes-display {
      white-space: normal;
    }

    .category-cell-name {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .category-name {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .category-toggle {
      min-width: 0;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0;
      border: none;
      background: none;
      font: inherit;
      font-weight: 600;
      color: var(--text-color);
      cursor: pointer;
      text-align: left;
    }

    .category-toggle:focus-visible {
      outline: none;
      box-shadow: var(--primary-focus-shadow);
      border-radius: 4px;
    }

    .category-toggle-icon {
      display: inline-block;
      width: 1em;
      font-size: 0.75em;
      color: var(--muted-color);
      transition: transform 0.15s;
    }

    .category-toggle[aria-expanded="true"] .category-toggle-icon {
      transform: rotate(90deg);
    }

    .category-toggle-spacer {
      display: inline-block;
      width: 1em;
    }

    /* Forecast looks different from actual (UX.md). */
    .category-view .category-plan {
      color: var(--muted-color);
      font-style: italic;
    }

    .category-budget-marker {
      font-style: normal;
      font-size: 0.8em;
      color: var(--primary-color);
      cursor: help;
    }

    /* Set plan sits in the money column; a control reads as text, not a number. */
    .category-view .category-budget-action {
      font-style: normal;
      font-family: var(--font-sans);
    }

    /* "+ Set a budget for <long name>" must wrap at phone width. */
    .category-budget-actions .category-budget-action {
      white-space: normal;
      overflow-wrap: anywhere;
      text-align: left;
    }

    .category-budget-line {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 10px;
    }

    .category-budget-summary.is-paused {
      color: var(--muted-color);
    }

    .category-budget-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      min-width: 0;
    }

    .category-difference.is-over .category-difference-text {
      color: var(--danger-color);
      font-weight: 600;
    }

    .category-meter {
      position: relative;
      display: block;
      height: 4px;
      margin-top: 4px;
      background: var(--border-color);
      border-radius: 2px;
    }

    .category-meter-fill {
      position: absolute;
      inset: 0 auto 0 0;
      background: var(--muted-color);
      border-radius: 2px;
    }

    .category-difference.is-over .category-meter-fill {
      background: var(--danger-color);
    }

    .category-meter-tick {
      position: absolute;
      top: -2px;
      bottom: -2px;
      width: 2px;
      margin-left: -1px;
      background: var(--text-color);
    }

    .category-pace-text,
    .category-pace-words {
      display: block;
      font-size: 0.85em;
      color: var(--muted-color);
    }

    .category-meter-today {
      position: absolute;
      top: -4px;
      bottom: -4px;
      width: 0;
      margin-left: -1px;
      border-left: 2px dotted var(--text-color);
    }

    .category-done {
      color: var(--success-color);
      white-space: nowrap;
    }

    .category-open-badge {
      text-transform: none;
      letter-spacing: 0;
    }

    .category-row-summary {
      display: none;
      font-size: 0.85em;
      color: var(--muted-color);
    }

    .category-total-row th,
    .category-total-row td {
      font-weight: 600;
      border-top: 2px solid var(--border-color);
    }

    /* The shared header-cell rule (sticky, no wrap) is for column headers, not this row header. */
    .category-total-row th {
      position: static;
      white-space: normal;
      box-shadow: none;
    }

    .category-group.htmx-request {
      opacity: 0.6;
    }

    .category-item-group {
      margin: 8px 0 4px;
      font-size: 0.8em;
      font-weight: 600;
      color: var(--muted-color);
      text-transform: uppercase;
    }

    .category-items {
      list-style: none;
      margin: 0;
      padding: 0;
    }

    .category-item {
      display: grid;
      grid-template-columns: 7rem minmax(0, 1fr) 7rem 10rem auto;
      grid-template-areas: "date desc amount chip actions";
      align-items: center;
      gap: 4px 10px;
      padding: 4px 0;
      border-bottom: 1px solid var(--border-color);
    }

    .category-item[data-linked="true"],
    .category-budget-line[data-linked="true"] {
      background: var(--accent-tint);
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    .category-item[data-status="reviewed"] {
      color: var(--muted-color);
    }

    .category-item-date { grid-area: date; color: var(--muted-color); }
    .category-item-desc { grid-area: desc; overflow-wrap: anywhere; }
    .category-item-amount { grid-area: amount; }
    .category-item-chip { grid-area: chip; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .category-item-actions { grid-area: actions; display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }

    .category-item-actions .manual-match-container,
    .category-item-actions .manual-match-display {
      display: inline-flex;
      gap: 4px;
    }

    .forecast-category-button {
      margin-left: 6px;
      vertical-align: middle;
    }

    .forecast-category-picker {
      grid-column: 1 / -1;
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      align-items: flex-start;
      padding: var(--space-1) 0;
    }

    .forecast-category-picker .select-search,
    .forecast-category-picker .transaction-category-select {
      width: min(100%, 24rem);
      max-width: 100%;
    }

    .forecast-category-scope {
      display: flex;
      flex-direction: column;
      gap: 2px;
      margin: 0;
      padding: 0;
      border: 0;
    }

    .forecast-category-scope legend {
      padding: 0;
      font-size: 0.85em;
      color: var(--muted-color);
    }

    .category-chip {
      font-size: 0.75em;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--border-color);
      white-space: nowrap;
    }

    .category-chip:empty {
      display: none;
    }

    .category-chip-open {
      border-color: var(--primary-color);
      color: var(--primary-color);
    }

    .category-item-btn {
      padding: 2px 8px;
      font-size: 0.85em;
      line-height: 1.4;
    }

    .category-view .alert {
      margin: 4px 0;
    }

    .category-empty {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    @media (max-width: ${PHONE_MAX_WIDTH}) {
      .category-view-table thead,
      .category-view-table [data-testid="category-plan"],
      .category-view-table [data-testid="category-difference"],
      .category-view-table [data-testid="category-charges"],
      .category-view-table [data-testid="category-open"] {
        display: none;
      }

      .category-view-table {
        width: 100%;
      }

      .category-row-summary {
        display: block;
      }

      .category-item {
        grid-template-columns: auto minmax(0, 1fr) auto;
        grid-template-areas:
          "desc desc amount"
          "date chip chip"
          "actions actions actions";
      }

      .category-item-date,
      .category-item-chip {
        font-size: 0.85em;
      }

      .category-item-actions {
        justify-content: flex-start;
      }
    }
  </style>`;
}
