import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink } from "./MonthLensBar";
import type { UnplannedRecurring, UnplannedRecurringPart } from "../../models/RecurringProposal";

export const UNPLANNED_RECURRING_URL = "/api/forecasts/recurring/unplanned";

function partUrl(part: UnplannedRecurringPart): string {
  const query = new URLSearchParams(part.categories.map((category) => ["recurring", category]));
  return `/api/transactions?${query.toString()}`;
}

function renderPart(part: UnplannedRecurringPart): string {
  return htmxLink(partUrl(part), 'data-testid="unplanned-recurring-part"', escapeHtml(`${part.category} ${part.count}`));
}

function head({ count, monthly }: UnplannedRecurring): string {
  const charges = count === 1 ? "recurring charge is" : "recurring charges are";
  return `${count} ${charges} unplanned, ${formatMoney(monthly, { whole: true })}/month: `;
}

// PRODUCT.md - Stance: what repeats outside the plan, linked to its rows; never what to drop.
export function renderUnplannedRecurringLine(reading: UnplannedRecurring | null): string {
  if (!reading) return "";
  const parts = reading.parts.map(renderPart).join(", ");
  return `<p class="unplanned-recurring-reading" data-testid="unplanned-recurring-reading">${escapeHtml(head(reading))}${parts}.</p>`;
}

export function getUnplannedRecurringStyles(): string {
  return `
    .unplanned-recurring-reading {
      margin: calc(-1 * var(--space-2)) 0 var(--space-3);
      padding: 0 var(--space-1);
      font-size: var(--text-sm);
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
  `;
}

/** The Days slot the reading loads into; an empty answer removes it. */
export function renderUnplannedRecurringSlot(): string {
  return `<div hx-get="${UNPLANNED_RECURRING_URL}" hx-trigger="load" hx-swap="outerHTML" data-testid="unplanned-recurring-slot"></div>`;
}
