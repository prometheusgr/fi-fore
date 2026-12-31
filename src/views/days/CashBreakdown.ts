import { escapeHtml, formatMoney } from "../BaseView";
import { createModal } from "../components/Modal";
import { getTransferBadge } from "../components/Badges";
import { formatMonthDisplay, formatShortDate } from "../../utils/dateUtils";
import { getPlanGapStyles, renderPlanGap } from "./CashPlanGap";
import type {
  BreakdownGroup,
  BreakdownLine,
  CashChurnTransaction,
  CashAccountSource,
  CashPlanRow,
  CashStatusBreakdown,
  CashStatusCell,
} from "../../models/CashStatusBreakdown";

export const CASH_BREAKDOWN_MODAL_ID = "cash-breakdown-modal";

export interface BreakdownLink {
  month: string;
  accountTypes: string[];
}

/** The attributes that open one cell's rows in the breakdown dialog (#1287) */
export function breakdownOpenAttrs(cell: CashStatusCell, link: BreakdownLink): string {
  const query = new URLSearchParams({ month: link.month, cell });
  for (const type of link.accountTypes) query.append("accountTypes", type);
  return `data-action="open-cash-breakdown" hx-get="/api/cash-status/breakdown?${escapeHtml(query.toString())}" hx-target="#cash-breakdown-body" hx-swap="innerHTML" aria-haspopup="dialog" aria-controls="${CASH_BREAKDOWN_MODAL_ID}"`;
}

/** The one dialog a Cash figure opens; its body is the cell's breakdown, loaded on open (#1287) */
export function renderCashBreakdownDialog(): string {
  return createModal({
    id: CASH_BREAKDOWN_MODAL_ID,
    title: "How it adds up",
    titleId: `${CASH_BREAKDOWN_MODAL_ID}-title`,
    content: `<div id="cash-breakdown-body" class="cash-breakdown-body" data-error-slot data-testid="cash-breakdown-body" aria-live="polite"><div class="loading-placeholder">Loading…</div></div>`,
    showCloseButton: true,
    showSubmitButton: false,
    cancelButtonText: "Close",
    cancelAttributes: { "data-action": "close-cash-breakdown" },
    size: "medium",
    attributes: {
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": `${CASH_BREAKDOWN_MODAL_ID}-title`,
      "data-testid": CASH_BREAKDOWN_MODAL_ID,
    },
  });
}

function transferNote(transaction: CashChurnTransaction): string {
  if (!transaction.transferAccountName) return "";
  const direction = transaction.amount < 0 ? "to" : "from";
  return ` ${getTransferBadge()} <span class="cash-breakdown-detail">${direction} ${escapeHtml(transaction.transferAccountName)}</span>`;
}

function transactionRow(transaction: CashChurnTransaction): string {
  return `<tr data-testid="cash-breakdown-transaction">
    <td class="cash-breakdown-date">${escapeHtml(formatShortDate(transaction.date))}</td>
    <td class="cash-breakdown-what">${escapeHtml(transaction.description)}<span class="cash-breakdown-detail">${escapeHtml(transaction.accountName)}</span>${transferNote(transaction)}</td>
    <td class="cash-breakdown-amount">${formatMoney(transaction.amount)}</td>
  </tr>`;
}

function cardPaymentWhen(plan: CashPlanRow): string {
  if (plan.paid) return "paid";
  return plan.overdue ? "was expected" : "on";
}

function planDetail(plan: CashPlanRow): string {
  const parts: string[] = [];
  if (plan.kind === "card-payment") {
    if (plan.date) parts.push(`${cardPaymentWhen(plan)} ${escapeHtml(formatShortDate(plan.date))}`);
    if (plan.detail) parts.push(`from ${escapeHtml(plan.detail)}`);
    if (plan.overdue) parts.push("not seen yet");
  } else if (plan.detail) {
    parts.push(escapeHtml(plan.detail));
  }
  if (plan.kind !== "card-payment" && plan.overdue && plan.date) parts.push(`was due ${escapeHtml(formatShortDate(plan.date))}`, "not matched yet");
  if (plan.planned !== null) {
    parts.push(`${formatMoney(Math.abs(plan.amount))} left of ${formatMoney(Math.abs(plan.planned))}${plan.kind === "budget" ? " budget" : ""}`);
  }
  return parts.length ? `<span class="cash-breakdown-detail">${parts.join(" · ")}</span>` : "";
}

// An inferred card payment says so in words and keeps the ~ fi-fore puts on a guess (#1865); a paid one is no guess (#2260).
function planRow(plan: CashPlanRow): string {
  const inferred = plan.kind === "card-payment" && !plan.paid;
  const label = `${escapeHtml(plan.label)}${inferred ? ` <span class="cash-breakdown-inferred">(inferred)</span>` : ""}`;
  const marks = `${plan.overdue ? ' data-overdue="true"' : ""}${plan.paid ? ' data-paid="true"' : ""}`;
  return `<tr data-testid="cash-breakdown-plan" data-kind="${plan.kind}"${marks}>
    <td class="cash-breakdown-date"></td>
    <td class="cash-breakdown-what">${label}${planDetail(plan)}</td>
    <td class="cash-breakdown-amount is-forecast">${inferred ? "~" : ""}${formatMoney(plan.amount)}</td>
  </tr>`;
}

function sourceText(source: CashAccountSource): string {
  if (source.kind === "bank") return `From your bank, as of ${formatShortDate(source.date)}`;
  if (source.kind === "statement") return `From your statement of ${formatShortDate(source.date)}`;
  return "From entries since your opening balance";
}

function sourceNote(source?: CashAccountSource): string {
  return source ? `<span class="cash-breakdown-detail" data-testid="cash-account-source">${escapeHtml(sourceText(source))}</span>` : "";
}

function lineRow(line: BreakdownLine): string {
  if (line.kind === "transaction") return transactionRow(line.transaction);
  if (line.kind === "plan") return planRow(line.plan);
  return `<tr data-testid="cash-breakdown-part">
    <td class="cash-breakdown-date"></td>
    <td class="cash-breakdown-what">${escapeHtml(line.label)}${sourceNote(line.source)}</td>
    <td class="cash-breakdown-amount${line.planned ? " is-forecast" : ""}">${formatMoney(line.amount)}</td>
  </tr>`;
}

function renderGroup(group: BreakdownGroup): string {
  const body = group.lines.length
    ? `<table class="cash-breakdown-table"><tbody>${group.lines.map(lineRow).join("")}</tbody></table>`
    : `<p class="cash-breakdown-empty">${escapeHtml(group.empty)}</p>`;
  const restates = group.restatesTotal ? " cash-breakdown-group-restates" : "";
  return `<section class="cash-breakdown-group${restates}"><h3>${escapeHtml(group.heading)}</h3>${body}</section>`;
}

// Written as the card writes it: Actual Revenue always carries +, a net from zero up, plan revenue above zero.
const PLUS_FROM: Partial<Record<CashStatusCell, (total: number) => boolean>> = {
  "actual-revenue": () => true,
  "actual-net": (total) => total >= 0,
  "remaining-net": (total) => total >= 0,
  "remaining-revenue": (total) => total > 0,
  "original-net": (total) => total >= 0,
  "original-revenue": (total) => total > 0,
};

function totalFigure(breakdown: CashStatusBreakdown): string {
  const plus = PLUS_FROM[breakdown.cell]?.(breakdown.total) ? "+" : "";
  return `${plus}${formatMoney(breakdown.total === 0 ? 0 : breakdown.total)}`;
}

/** One cell's rows and the total they add up to, the number on its card (#1287) */
export function renderCashBreakdown(breakdown: CashStatusBreakdown): string {
  return `<div class="cash-breakdown" data-testid="cash-breakdown" data-cell="${breakdown.cell}">
    <p class="cash-breakdown-cell"><strong>${escapeHtml(breakdown.title)}</strong> · ${escapeHtml(formatMonthDisplay(breakdown.month))}</p>
    ${breakdown.groups.map(renderGroup).join("")}
    <div class="cash-breakdown-total" data-testid="cash-breakdown-total">
      <span>${escapeHtml(breakdown.title)}</span>
      <span class="cash-breakdown-amount${breakdown.planned ? " is-forecast" : ""}">${totalFigure(breakdown)}</span>
    </div>
    ${breakdown.basis ? `<p class="cash-breakdown-basis">${escapeHtml(breakdown.basis)}</p>` : ""}
    ${breakdown.planGap ? renderPlanGap(breakdown.planGap, breakdown.title) : ""}
  </div>`;
}

export function getCashBreakdownStyles(): string {
  return `${getPlanGapStyles()}
    .cash-breakdown-cell {
      margin: 0 0 var(--space-3);
      color: var(--text-muted);
    }

    .cash-breakdown-group-restates {
      border-top: 1px solid var(--border);
      margin-top: var(--space-4);
    }

    .cash-breakdown-group h3 {
      font-size: var(--text-sm);
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin: var(--space-4) 0 var(--space-2);
    }

    .cash-breakdown-table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-sm);
    }

    .cash-breakdown-table td {
      padding: var(--space-1) var(--space-2);
      border-bottom: 1px solid var(--surface-sunken);
      vertical-align: top;
    }

    .cash-breakdown-date {
      white-space: nowrap;
      color: var(--text-muted);
      width: 1%;
    }

    .cash-breakdown-detail {
      display: block;
      font-size: var(--text-xs);
      color: var(--text-muted);
    }

    .cash-breakdown-what .badge {
      margin-top: var(--space-1);
    }

    .cash-breakdown-amount {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    .cash-breakdown-empty,
    .cash-breakdown-basis {
      font-size: var(--text-sm);
      color: var(--text-muted);
      margin: var(--space-2) 0;
    }

    .cash-breakdown-total {
      display: flex;
      justify-content: space-between;
      gap: var(--space-3);
      margin-top: var(--space-3);
      padding: var(--space-2);
      border-top: 2px solid var(--border-strong);
      font-weight: bold;
    }
  `;
}
