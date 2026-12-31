/** Names each match that moves a total across the month edge, so the totals explain themselves (#1467) */

import { CrossMonthMatch } from "../../../models/Reconciliation";
import { escapeHtml, formatDate, formatMoney } from "../../BaseView";
import { formatMonthDisplay } from "../../../utils/dateUtils";

export const CROSS_MONTH_ICON = `<span class="cross-month-icon" aria-hidden="true">⇄</span>`;

function lineText(match: CrossMonthMatch): string {
  const where =
    match.direction === "out"
      ? `counts toward ${formatMonthDisplay(match.other_month, "long")}'s plan`
      : `paid in ${formatMonthDisplay(match.other_month, "long")}, counted there`;
  return `${escapeHtml(match.description)} · ${formatDate(match.date)} · ${formatMoney(Math.abs(match.amount))} — ${where}`;
}

export function renderCrossMonthNote(
  matches: CrossMonthMatch[] | undefined,
  flow: CrossMonthMatch["flow"],
): string {
  const lines = (matches ?? []).filter((m) => m.flow === flow);
  if (lines.length === 0) return "";
  return `<div class="cross-month-note" data-testid="cross-month-note-${flow}">
          <p class="cross-month-heading">${CROSS_MONTH_ICON} Matched across a month edge</p>
          <ul class="cross-month-list">${lines.map((m) => `<li>${lineText(m)}</li>`).join("")}</ul>
        </div>`;
}

export function getCrossMonthNoteStyles(): string {
  return `
    .cross-month-note { margin-top: var(--space-2); font-size: var(--text-sm); color: var(--text-muted); text-align: left; }
    .cross-month-heading { margin: 0; font-weight: 600; }
    .cross-month-list { margin: var(--space-1) 0 0; padding-left: var(--space-4); }
    .cross-month-icon { margin-right: var(--space-1); }`;
}
