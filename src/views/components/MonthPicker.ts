import { escapeHtml } from "../BaseView";
import { createModal } from "./Modal";

export const MONTH_PICKER_ID = "days-month-picker";
const PICKER_BODY_ID = `${MONTH_PICKER_ID}-body`;
const LOADING = '<div class="loading-placeholder">Loading…</div>';

// The period chip's attributes: it opens the picker, which loads its months from GET /days/month-picker (#2335).
export function monthPickerChipAttributes(params: URLSearchParams): string {
  return `aria-controls="${MONTH_PICKER_ID}" hx-get="/days/month-picker?${escapeHtml(params.toString())}" hx-target="#${PICKER_BODY_ID}" hx-swap="innerHTML" hx-sync="this:replace"`;
}

export type PickerNoun = "month" | "year" | "range";

export function renderMonthPickerDialog(noun: PickerNoun = "month"): string {
  return createModal({
    id: MONTH_PICKER_ID,
    title: `Choose a ${noun}`,
    titleId: `${MONTH_PICKER_ID}-title`,
    content: `<div id="${PICKER_BODY_ID}" class="month-picker-body" data-error-slot data-testid="days-month-picker-body">${LOADING}</div>`,
    showCloseButton: true,
    showSubmitButton: false,
    cancelButtonText: "Close",
    cancelAttributes: { "data-action": "close-month-picker" },
    size: "small",
    attributes: {
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": `${MONTH_PICKER_ID}-title`,
      "data-testid": MONTH_PICKER_ID,
    },
  });
}

export function getMonthPickerStyles(): string {
  return `
    .month-picker-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }
    .month-option {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0 var(--space-3);
      align-items: center;
      min-height: 44px;
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--border-strong);
      border-radius: var(--card-radius);
      color: var(--text);
      text-decoration: none;
    }
    .month-option:hover { border-color: var(--accent); }
    .month-option[aria-current="true"] {
      border-color: var(--accent);
      background: var(--accent-tint);
    }
    .month-option-name { font-weight: 600; }
    .month-option .period-relative { grid-column: 1; }
    .month-option-count {
      grid-column: 2;
      grid-row: 1 / span 2;
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .month-option-count.has-items {
      padding: 1px 8px;
      border-radius: 999px;
      background: var(--attention-tint);
      color: var(--attention);
      font-weight: 700;
    }
    .month-picker-empty { margin: 0; color: var(--text-muted); }
  `;
}
