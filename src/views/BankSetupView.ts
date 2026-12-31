import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { Account } from "../models/Account";
import { Bank } from "../models/Bank";

export type BankSetupNotice =
  | { kind: "created"; accountName: string; bankId: number }
  | { kind: "error"; message: string };

export interface BankSetupData {
  banks: Bank[];
  accounts: Account[];
  /** What the last action did, shown above the form. */
  notice?: BankSetupNotice;
}

export function generateBankSetupView(data: BankSetupData): string {
  const content = `
    <style>${getBankSetupStyles()}</style>

    <section class="page-section">
      <div class="section-header">
        ${renderPurposeLine("bank-setup")}
      </div>

      <div id="bank-setup-content">
        ${generateBankSetupContent(data)}
      </div>
    </section>
  `;

  return wrapWithNavigation("Bank Setup", content, "bank-setup");
}

export function generateBankSetupContent(data: BankSetupData): string {
  return `
    ${data.notice ? generateNotice(data.notice) : ""}
    ${generateAddBankForm()}
    ${generateBankList(data)}
    ${generateUnlinkedAccounts(data)}
  `;
}

function generateNotice(notice: BankSetupNotice): string {
  if (notice.kind === "error") {
    return `<div class="alert alert-error" role="alert" data-testid="account-create-error">${escapeHtml(notice.message)}</div>`;
  }
  const url = `/api/import?option=download&amp;bank=${notice.bankId}`;
  return `<div class="alert alert-success" role="status" data-testid="account-created">
      Created account ${escapeHtml(notice.accountName)} and linked it to the bank.
      <a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true"
         data-testid="open-bank-browser">Open in bank browser →</a>
    </div>`;
}

function generateAddBankForm(): string {
  return `
    <div class="add-bank-form" style="margin-bottom: 2rem;">
      <h3>Add Bank</h3>
      <form
        hx-post="/api/banks"
        hx-target="#bank-setup-content"
        hx-swap="innerHTML"
        style="display: flex; gap: 1rem; align-items: flex-end; flex-wrap: wrap;"
      >
        <div class="form-group">
          <label for="bank-name">Bank Name</label>
          <input type="text" name="name" id="bank-name" placeholder="e.g. Capital One" required
            data-testid="bank-name-input" style="min-width: 200px;" />
        </div>
        <div class="form-group" style="flex: 1; min-width: 250px;">
          <label for="bank-url">Login URL (optional)</label>
          <input type="url" name="url" id="bank-url" placeholder="https://www.mybank.com/login"
            data-testid="bank-url-input" style="width: 100%;" />
        </div>
        <div class="form-group" style="align-self: flex-end;">
          <button type="submit" class="btn btn-primary" data-testid="add-bank-btn">Add Bank</button>
        </div>
      </form>
    </div>
  `;
}

function generateBankList(data: BankSetupData): string {
  if (data.banks.length === 0) {
    return `<p class="empty-state" data-testid="no-banks-message">No banks configured yet. Add one above.</p>`;
  }

  const rows = data.banks.map((bank) => generateBankRow(bank, data.accounts)).join("");

  return `
    <div style="margin-bottom: 2rem;">
      <h3>Configured Banks</h3>
      <table class="data-table" data-testid="banks-table">
        <thead>
          <tr>
            <th>Bank Name</th>
            <th>Login URL</th>
            <th>Linked Accounts</th>
            <th style="width: 120px;">Actions</th>
          </tr>
        </thead>
        <tbody id="banks-table-body">
          ${rows}
        </tbody>
      </table>
    </div>
  `;
}

export function generateBankRow(bank: Bank, allAccounts: Account[]): string {
  const linkedAccounts = allAccounts.filter((a) => a.bank_id === bank.id);
  const accountNames = linkedAccounts.length > 0
    ? linkedAccounts.map((a) => escapeHtml(a.name)).join(", ")
    : `<span style="color: var(--muted-color); font-style: italic;">None</span>`;

  return `
    <tr id="bank-row-${bank.id}" data-testid="bank-row-${bank.id}">
      <td>
        <form
          hx-put="/api/banks/${bank.id}"
          hx-target="#bank-setup-content"
          hx-swap="innerHTML"
          id="bank-form-${bank.id}"
          style="display: contents;"
        >
          <input type="text" name="name" value="${escapeHtml(bank.name)}"
            data-testid="bank-name-${bank.id}" style="width: 100%; padding: 0.3rem 0.5rem; font-size: 0.85rem;" required />
        </form>
      </td>
      <td>
        <input type="url" name="url" value="${escapeHtml(bank.url || "")}" form="bank-form-${bank.id}"
          placeholder="https://www.mybank.com/login"
          data-testid="bank-url-${bank.id}" style="width: 100%; padding: 0.3rem 0.5rem; font-size: 0.85rem;" />
      </td>
      <td data-testid="bank-accounts-${bank.id}">${accountNames}</td>
      <td style="white-space: nowrap;">
        <button type="submit" form="bank-form-${bank.id}" class="btn btn-sm btn-primary"
          data-testid="save-bank-${bank.id}">Save</button>
        ${bank.url && linkedAccounts.length === 0 ? generateCreateAccountButton(bank) : ""}
        <button
          class="btn btn-sm btn-danger"
          hx-delete="/api/banks/${bank.id}"
          hx-target="#bank-setup-content"
          hx-swap="innerHTML"
          hx-confirm="Delete ${escapeHtml(bank.name)}? Accounts will be unlinked."
          data-testid="delete-bank-${bank.id}"
          style="margin-left: 0.25rem;"
        >Delete</button>
      </td>
    </tr>
  `;
}

function generateCreateAccountButton(bank: Bank): string {
  return `<button
          class="btn btn-sm btn-secondary"
          hx-post="/api/banks/${bank.id}/create-account"
          hx-target="#bank-setup-content"
          hx-swap="innerHTML"
          data-testid="create-account-${bank.id}"
          style="margin-left: 0.25rem;"
        >Create account</button>`;
}

function generateUnlinkedAccounts(data: BankSetupData): string {
  const unlinked = data.accounts.filter((a) => !a.bank_id);
  if (unlinked.length === 0 || data.banks.length === 0) return "";

  const rows = unlinked.map((account) => {
    const bankOptions = data.banks
      .map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
      .join("");

    return `
      <tr data-testid="unlinked-account-${account.id}">
        <td>${escapeHtml(account.name)}</td>
        <td>${escapeHtml(account.account_type)}</td>
        <td>
          <form
            hx-post="/api/banks/link-account/${account.id}"
            hx-target="#bank-setup-content"
            hx-swap="innerHTML"
            style="display: flex; gap: 0.5rem; align-items: center;"
          >
            <select name="bankId" data-testid="link-bank-select-${account.id}" style="flex: 1; padding: 0.3rem 0.5rem; font-size: 0.85rem;">
              <option value="">Select bank...</option>
              ${bankOptions}
            </select>
            <button type="submit" class="btn btn-sm btn-secondary" data-testid="link-account-${account.id}">Link</button>
          </form>
        </td>
      </tr>
    `;
  }).join("");

  return `
    <div>
      <h3>Unlinked Accounts</h3>
      <p style="color: var(--muted-color); font-size: 0.9rem; margin-bottom: 0.75rem;">
        These accounts are not linked to a bank. Link them to enable grouped browser tabs.
      </p>
      <table class="data-table" data-testid="unlinked-accounts-table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Type</th>
            <th>Link to Bank</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function getBankSetupStyles(): string {
  return `
    .add-bank-form .form-group {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .add-bank-form label {
      font-size: 0.85rem;
      font-weight: 500;
      color: var(--muted-color);
    }
    .empty-state {
      color: var(--muted-color);
      padding: 2rem;
      text-align: center;
    }
  `;
}
