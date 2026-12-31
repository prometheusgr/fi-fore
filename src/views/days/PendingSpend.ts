import { escapeHtml, formatMoney } from "../BaseView";
import { renderGroupUncapped, type CashNoteGroup } from "./CashNotes";
import type { CashStatusData, PendingSpendLine } from "../../models/CashStatusBreakdown";

function pendingLine(line: PendingSpendLine): string {
  const noun = line.amount > 0 ? "pending deposits" : "pending";
  const rows = `${line.count} ${line.count === 1 ? "transaction" : "transactions"}`;
  return `<li data-testid="pending-spend-item">Excludes ${formatMoney(Math.abs(line.amount))} ${noun} on ${escapeHtml(line.accountName)} (${rows})</li>`;
}

// "Excludes $300.00 pending on Checking (2 transactions)": the cards stay posted-only, the line says what the bank already counts (#1889).
export function pendingSpendGroup(data: CashStatusData): CashNoteGroup {
  return {
    lines: (data.pendingSpend ?? []).filter((line) => line.amount !== 0).map(pendingLine),
    list: (items, continued) =>
      `<ul class="pending-spend"${continued ? "" : ' data-testid="pending-spend"'} aria-label="Pending bank rows not in these figures">${items}</ul>`,
  };
}

export function renderPendingSpend(data: CashStatusData): string {
  return renderGroupUncapped(pendingSpendGroup(data));
}

export function getPendingSpendStyles(): string {
  return `
      .pending-spend { list-style: none; margin: var(--space-2) 0 0; padding: 0; font-size: var(--text-sm); color: var(--text-muted); }
      .pending-spend li + li { margin-top: var(--space-1); }`;
}
