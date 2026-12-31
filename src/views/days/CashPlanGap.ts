import { escapeHtml, formatMoney } from "../BaseView";
import { getTransferBadge } from "../components/Badges";
import { formatShortDate } from "../../utils/dateUtils";
import type { PlanGap, PlanGapGroup, PlanGapKind, PlanGapLine } from "../../models/CashStatusBreakdown";
import { daysUrl } from "./DaysTabs";

function headingOf(kind: PlanGapKind, monthOpen: boolean): string {
  if (kind === "unplanned") return "Not in the plan";
  if (kind === "off-amount") return "Different from the plan";
  return monthOpen ? "Planned, not seen yet" : "Planned, not seen";
}

const OTHER_DETAIL =
  "Plan lines fi-fore can't tie to one cash row: paid in another month or from another account, or rows matched to another month's plan.";

function signed(value: number): string {
  const amount = value === 0 ? 0 : value;
  return `${amount > 0 ? "+" : ""}${formatMoney(amount)}`;
}

// Following the link closes the dialog and opens Days › Categories, which reveals the row (public/category-view-controller.js).
function labelOf(line: PlanGapLine, month: string): string {
  const inferred = line.inferred ? ` <span class="cash-breakdown-inferred">(inferred)</span>` : "";
  if (!line.item) return `${escapeHtml(line.label)}${inferred}`;
  const href = `${daysUrl({ month, tab: "categories" })}#item-${encodeURIComponent(line.item)}`;
  return `<a href="${escapeHtml(href)}" class="cash-plan-gap-link" data-action="close-cash-breakdown" data-testid="cash-plan-gap-link">${escapeHtml(line.label)}</a>${inferred}`;
}

function planFacts(line: PlanGapLine): string[] {
  if (line.planned === null) return [];
  const plan = `${line.budget ? "budget" : "planned"} ${formatMoney(line.planned)}`;
  return line.actual === null ? [plan] : [plan, `${line.budget ? "spent" : "actual"} ${formatMoney(line.actual)}`];
}

function detailOf(line: PlanGapLine): string {
  const parts = planFacts(line).map(escapeHtml);
  if (line.kind === "unplanned" && line.actual !== null && line.actual !== line.amount) {
    parts.push(`part of a ${escapeHtml(formatMoney(line.actual))} row`);
  }
  if (line.kind === "missing" && line.inferred && line.date) parts.push(`expected ${escapeHtml(formatShortDate(line.date))}`);
  if (line.accountName) parts.push(escapeHtml(line.accountName));
  const transfer = line.transferAccountName
    ? ` ${getTransferBadge()} ${line.amount < 0 ? "to" : "from"} ${escapeHtml(line.transferAccountName)}`
    : "";
  return parts.length || transfer ? `<span class="cash-breakdown-detail">${parts.join(" · ")}${transfer}</span>` : "";
}

function lineRow(line: PlanGapLine, month: string): string {
  const date = line.kind === "missing" || !line.date ? "" : escapeHtml(formatShortDate(line.date));
  return `<tr data-testid="cash-plan-gap-line" data-kind="${line.kind}">
    <td class="cash-breakdown-date">${date}</td>
    <td class="cash-breakdown-what">${labelOf(line, month)}${detailOf(line)}</td>
    <td class="cash-breakdown-amount">${signed(line.amount)}</td>
  </tr>`;
}

function moreRow(more: NonNullable<PlanGapGroup["more"]>): string {
  return `<tr data-testid="cash-plan-gap-more">
    <td class="cash-breakdown-date"></td>
    <td class="cash-breakdown-what">and ${more.count} more</td>
    <td class="cash-breakdown-amount">${signed(more.amount)}</td>
  </tr>`;
}

function groupSection(group: PlanGapGroup, gap: PlanGap): string {
  const rows = group.lines.map((line) => lineRow(line, gap.month)).join("") + (group.more ? moreRow(group.more) : "");
  return `<section class="cash-breakdown-group" data-testid="cash-plan-gap-group" data-kind="${group.kind}">
    <h3>${headingOf(group.kind, gap.monthOpen)}</h3>
    <table class="cash-breakdown-table"><tbody>${rows}</tbody></table>
  </section>`;
}

function otherSection(gap: PlanGap): string {
  if (gap.other === 0) return "";
  return `<section class="cash-breakdown-group" data-testid="cash-plan-gap-other">
    <h3>Not tied to one row</h3>
    <table class="cash-breakdown-table"><tbody><tr>
      <td class="cash-breakdown-date"></td>
      <td class="cash-breakdown-what">The rest of the difference<span class="cash-breakdown-detail">${escapeHtml(OTHER_DETAIL)}</span></td>
      <td class="cash-breakdown-amount">${signed(gap.other)}</td>
    </tr></tbody></table>
  </section>`;
}

const isAsPlanned = (gap: PlanGap) => gap.delta === 0 && gap.other === 0 && gap.groups.every((g) => g.lines.length === 0);

/** The Money in and out cell (title) set against the month plan, and the rows that made the difference; the parts add up to it (#1288) */
export function renderPlanGap(gap: PlanGap, title: string): string {
  const summary = `${escapeHtml(title)} ${signed(gap.actualNet)} · month plan <span class="is-forecast">${signed(gap.planNet)}</span>`;
  const body = isAsPlanned(gap)
    ? `<p class="cash-breakdown-empty" data-testid="cash-plan-gap-empty">As predicted: ${escapeHtml(title.toLowerCase())} matches the month plan.</p>`
    : gap.groups.filter((g) => g.lines.length > 0).map((g) => groupSection(g, gap)).join("") + otherSection(gap);
  const basis = gap.monthOpen
    ? `<p class="cash-breakdown-basis" data-testid="cash-plan-gap-basis">The month is still open: plan lines not seen yet may still arrive.</p>`
    : "";
  return `<div class="cash-plan-gap" data-testid="cash-plan-gap">
    <h3 class="cash-plan-gap-heading">Against the month plan</h3>
    <p class="cash-breakdown-cell" data-testid="cash-plan-gap-summary">${summary}</p>
    ${body}
    <div class="cash-breakdown-total" data-testid="cash-plan-gap-total">
      <span>Difference</span>
      <span class="cash-breakdown-amount">${signed(gap.delta)}</span>
    </div>
    ${basis}
  </div>`;
}

export function getPlanGapStyles(): string {
  return `
    .cash-plan-gap {
      margin-top: var(--space-5);
      padding-top: var(--space-3);
      border-top: 1px solid var(--border);
    }

    .cash-plan-gap-heading {
      font-size: var(--text-base);
      margin: 0 0 var(--space-2);
    }

    .cash-plan-gap-link {
      color: var(--accent-hover);
      overflow-wrap: anywhere;
    }
  `;
}
