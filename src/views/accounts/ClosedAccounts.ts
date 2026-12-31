import { createModal } from "../components/Modal";
import { escapeHtml } from "../BaseView";

export function renderCloseAccountDialog(today: string): string {
  return createModal({
    id: "closeAccountModal",
    title: "Close account",
    titleId: "closeAccountTitle",
    size: "small",
    formId: "closeAccountForm",
    submitButtonText: "Close account",
    submitAttributes: { "data-testid": "close-account-submit" },
    cancelAttributes: { "data-action": "cancel-close-account" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "closeAccountTitle", "data-testid": "close-account-dialog" },
    content: `
      <form id="closeAccountForm" data-testid="close-account-form">
        <input type="hidden" name="account_id">
        <p data-testid="close-account-name"></p>
        <div class="form-group">
          <label for="closeAccountDate">Closed on</label>
          <input type="date" id="closeAccountDate" name="closed_on" value="${escapeHtml(today)}" max="${escapeHtml(today)}" data-today="${escapeHtml(today)}" required>
        </div>
        <p class="close-account-hint">Its history stays: months before the close still count. From that month it leaves Current cash and projections, and sync stops now. You can reopen it.</p>
      </form>`,
  });
}

export function getClosedAccountsStyles(): string {
  return `
      .close-account-hint { font-size: var(--text-sm); color: var(--text-muted); margin: var(--space-2) 0 0; }`;
}
