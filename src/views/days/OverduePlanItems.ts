import { escapeHtml, formatMoney } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { renderGroupUncapped, type CashNoteGroup } from "./CashNotes";
import type { CashPlanRow, CashStatusData } from "../../models/CashStatusBreakdown";
import { daysUrl } from "./DaysTabs";

function overdueRows(data: CashStatusData): CashPlanRow[] {
  const plan = data.rows?.plan;
  return plan ? [...plan.projectionIncome, ...plan.projectionExpense].filter((row) => row.overdue && row.date && row.kind !== "card-payment") : [];
}

function amountLeft(row: CashPlanRow): string {
  const left = `<span class="is-forecast">${formatMoney(Math.abs(row.amount))}</span>`;
  return row.planned === null ? left : `${left} left of ${formatMoney(Math.abs(row.planned))}`;
}

function overdueLine(row: CashPlanRow, href: string): string {
  return `<li data-testid="overdue-plan-item" data-date="${escapeHtml(row.date ?? "")}" data-overdue="true">${escapeHtml(row.label)} ${amountLeft(row)} was due ${escapeHtml(formatShortDate(row.date ?? ""))}; not matched yet. <a href="${escapeHtml(href)}">Match it in Needs Review</a></li>`;
}

// "Rent $2,000.00 was due Nov 1; not matched yet." per item, then one "The projected month-end still counts it." for all: stated, never guessed across categories (#1891).
export function overduePlanItemsGroup(data: CashStatusData): CashNoteGroup {
  const rows = overdueRows(data);
  const href = data.needsReviewHref ?? daysUrl({ month: data.currentMonth, tab: "review" });
  const counted = `<li data-testid="overdue-plan-counted">The projected month-end still counts ${rows.length === 1 ? "it" : "them"}.</li>`;
  return {
    lines: rows.length === 0 ? [] : [...rows.map((row) => overdueLine(row, href)), counted],
    list: (items, continued) =>
      `<ul class="overdue-plan-items"${continued ? "" : ' data-testid="overdue-plan-items"'} aria-label="Plan items past their due day">${items}</ul>`,
  };
}

export function renderOverduePlanItems(data: CashStatusData): string {
  return renderGroupUncapped(overduePlanItemsGroup(data));
}

export function getOverduePlanItemsStyles(): string {
  return `
      .overdue-plan-items { list-style: none; margin: var(--space-2) 0 0; padding: 0; font-size: var(--text-sm); }
      .overdue-plan-items a { color: var(--accent); }
      .overdue-plan-items li + li { margin-top: var(--space-1); }`;
}
