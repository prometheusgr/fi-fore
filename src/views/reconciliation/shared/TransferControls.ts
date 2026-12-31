/** TransferControls - mark a lone transaction as a transfer, and list the ones already marked (docs/TRANSFERS_SPEC.md) */

import { TransferLegSummary } from "../../../models/Reconciliation";
import { escapeHtml, formatDate, formatMoney, getAmountClass } from "../../BaseView";
import { getAutoPairedBadge, getTransferBadge } from "../../components/Badges";

/** A quiet row action; the controller opens an inline picker for the other account. */
export function generateMarkAsTransferButton(transactionId: number, account: string): string {
  return `
    <button type="button" class="btn btn-secondary btn-sm"
            data-action="mark-as-transfer"
            data-testid="mark-as-transfer"
            data-transaction-id="${transactionId}"
            data-account="${escapeHtml(account)}"
            title="Moving money between your own accounts. It won't count as spending or income.">
      Mark as transfer
    </button>`;
}

function directionText(leg: TransferLegSummary): string {
  const other = escapeHtml(leg.other_account);
  return leg.amount < 0 ? `to ${other}` : `from ${other}`;
}

/** Transfers this month, collapsed, so a mistaken mark can be undone in one click. */
export function generateTransferItems(legs: TransferLegSummary[]): string {
  if (legs.length === 0) return "";

  const rows = legs
    .map(
      (leg) => `
        <tr class="transfer-row" data-testid="transfer-item">
          <td class="transfer-desc-cell">${formatDate(leg.date)} · ${escapeHtml(leg.description)}</td>
          <td class="transfer-account-cell">${getTransferBadge()}${leg.auto_paired ? " " + getAutoPairedBadge() : ""} ${escapeHtml(leg.account)} ${directionText(leg)}</td>
          <td class="transfer-amount-cell ${getAmountClass(leg.amount)}">${formatMoney(leg.amount)}</td>
          <td class="transfer-actions-cell">
            <button type="button" class="btn btn-secondary btn-sm"
                    data-action="unmark-transfer"
                    data-testid="transfer-unmark"
                    data-transaction-id="${leg.transaction_id}">
              ${leg.auto_paired ? "Unpair" : "Unmark"}
            </button>
          </td>
        </tr>`,
    )
    .join("");

  return `
    <details class="needs-review-subsection" data-testid="transfer-items">
      <summary class="needs-review-subtitle">Transfers (${legs.length})</summary>
      <p class="subtitle-hint">Moving money between your own accounts. These don't count as spending or income.</p>
      <table class="needs-review-table">
        <tbody>${rows}</tbody>
      </table>
    </details>
  `;
}
