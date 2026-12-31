import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink } from "../components/MonthLensBar";
import { renderGroupUncapped, type CashNoteGroup } from "./CashNotes";
import type { CashBankGap, CashStatusData } from "../../models/CashStatusBreakdown";
import { accountPageUrl } from "../../models/AccountPage";

// The bank's figure names the pending it includes, so "apart" is always what pending leaves unexplained.
function bankFigure(gap: CashBankGap): string {
  if (gap.pending === 0) return formatMoney(gap.bank);
  const noun = gap.pending > 0 ? "pending deposits" : "pending";
  return `${formatMoney(gap.bank)} including ${formatMoney(Math.abs(gap.pending))} ${noun}`;
}

function gapLine(gap: CashBankGap): string {
  const account = htmxLink(accountPageUrl(gap.accountId), 'data-testid="cash-gap-account"', escapeHtml(gap.accountName));
  return `<li data-testid="cash-gap-item">fi-fore ${formatMoney(gap.fiFore)} · bank ${bankFigure(gap)} · ${formatMoney(gap.unexplained)} apart on ${account}</li>`;
}

// "fi-fore $4,250.00 · bank $4,000.00 · $250.00 apart on Checking": a reading, the check itself is on the account's page (#1886, #2470).
export function cashBankGapGroup(data: CashStatusData): CashNoteGroup {
  return {
    lines: (data.cashGaps ?? []).map(gapLine),
    list: (items, continued) =>
      `<ul class="cash-gap"${continued ? "" : ' data-testid="cash-gap"'} aria-label="Where fi-fore's cash and the bank's balance differ">${items}</ul>`,
  };
}

export function renderCashBankGaps(data: CashStatusData): string {
  return renderGroupUncapped(cashBankGapGroup(data));
}

export function getCashBankGapStyles(): string {
  return `
      .cash-gap { list-style: none; margin: var(--space-2) 0 0; padding: 0; font-size: var(--text-sm); color: var(--text-muted); }
      .cash-gap li + li { margin-top: var(--space-1); }
      .cash-gap a { color: var(--accent); }`;
}
