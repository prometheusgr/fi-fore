/** Accounts' dialogs, shared by the list (#2469) and each account's page (#2470): Create/Edit, Close and Delete, all on createModal */

import { AccountType } from "../../models/Account";
import { Bank } from "../../models/Bank";
import { LOAN_ACCOUNT_CHOICE, LOAN_TERM_YEARS_CHOICES } from "../../models/Loan";
import type { OwnedKind } from "../../models/OwnedAsset";
import type { LoanPaymentChoice } from "../../services/LoanService";
import { escapeHtml, formatMoney } from "../BaseView";
import { createModal } from "../components/Modal";
import { generateCategoryOptions } from "../components/CategoryDropdown";
import type { CategoryWithPath } from "../../models/Category";
import { isUncategorized } from "../../utils/CategoryClassificationUtils";
import { getClosedAccountsStyles, renderCloseAccountDialog } from "./ClosedAccounts";

export interface OwnedAssetChoice {
  id: number;
  name: string;
  kind: OwnedKind;
}

const TYPE_CHOICES: { id: string; value: string; label: string }[] = [
  { id: "accountTypeCash", value: AccountType.CASH, label: "Cash" },
  { id: "accountTypeCredit", value: AccountType.CREDIT, label: "Credit" },
  { id: "accountTypeLoan", value: LOAN_ACCOUNT_CHOICE, label: "Loan" },
  { id: "accountTypeInvestment", value: AccountType.INVESTMENT, label: "Investment" },
];

function renderTypeChoices(): string {
  const choices = TYPE_CHOICES.map(
    (choice, index) => `<label class="account-type-choice">
                <input type="radio" id="${choice.id}" name="account_type" value="${choice.value}"${index === 0 ? " required" : ""}>
                <span>${choice.label}</span>
              </label>`,
  ).join("");
  return `<fieldset class="account-type-choices"><legend>Account Type</legend>${choices}</fieldset>`;
}

function paymentOption(choice: LoanPaymentChoice): string {
  return `<option value="${choice.id}">${escapeHtml(choice.label)} · ${formatMoney(Math.abs(choice.amount))} ${choice.frequency}</option>`;
}

function termYearsOptions(): string {
  return LOAN_TERM_YEARS_CHOICES.map((y) => `<option value="${y}">${y} years</option>`).join("");
}

function paysForOptions(assets: OwnedAssetChoice[]): string {
  return assets.map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("");
}

function renderPaysForField(assets: OwnedAssetChoice[]): string {
  return `
            <div class="form-group">
              <label for="loanPaysFor">Pays for</label>
              <select id="loanPaysFor" name="pays_for_asset_id" data-testid="loan-pays-for">
                <option value="">—</option>
                ${paysForOptions(assets)}
                <option value="new">+ Add something you own</option>
              </select>
            </div>`;
}

function renderLoanFields(choices: LoanPaymentChoice[], ownedAssets?: OwnedAssetChoice[]): string {
  const none = choices.length === 0 ? `<p class="account-form-hint">No recurring plan item paid from cash yet.</p>` : "";
  const paysFor = ownedAssets ? renderPaysForField(ownedAssets) : "";
  return `
          <fieldset id="loanFields" class="account-loan-fields" data-testid="loan-fields" hidden>
            <legend>Loan</legend>
            <p class="account-form-hint">From your loan statement. Years projects the loan once both are filled in.</p>
            <div class="form-group">
              <label for="loanRate">Interest rate (% a year)</label>
              <input type="number" id="loanRate" name="annual_rate" min="0" max="99.999" step="0.001" inputmode="decimal" placeholder="e.g., 6.5">
            </div>
            <div class="form-group">
              <label for="loanPayment">Planned payment</label>
              <select id="loanPayment" name="payment_forecast_id">
                <option value="">None yet</option>
                ${choices.map(paymentOption).join("")}
              </select>
              ${none}
            </div>
            <div class="form-group">
              <label for="loanEscrow">Escrow — taxes &amp; insurance (optional)</label>
              <input type="number" id="loanEscrow" name="escrow_monthly" min="0" step="0.01" inputmode="decimal" placeholder="e.g., 518.93" data-testid="loan-escrow">
              <p class="account-form-hint">The part of the payment that isn't principal or interest. Payoff subtracts it.</p>
            </div>
            <div class="form-group">
              <label for="loanMaturity">Maturity date</label>
              <input type="month" id="loanMaturity" name="maturity_month" data-testid="loan-maturity">
            </div>
            <div class="form-group">
              <label for="loanTermYears">Loan term (optional)</label>
              <select id="loanTermYears" name="term_years" data-testid="loan-term-years">
                <option value="">—</option>
                ${termYearsOptions()}
              </select>
            </div>
            ${paysFor}
          </fieldset>`;
}

function renderBankFields(banks: Bank[] | undefined): string {
  const options = (banks ?? [])
    .map((bank) => `<option value="${bank.id}" data-url="${escapeHtml(bank.url || "")}">${escapeHtml(bank.name)}</option>`)
    .join("");
  return `
          <fieldset id="bankFields" class="account-bank-fields">
            <legend>Bank</legend>
            <p class="account-form-hint">Optional: link this account to a bank for embedded browser import</p>
            <div class="form-group">
              <label for="bankSelect">Select Bank</label>
              <select id="bankSelect" name="bank_id">
                <option value="">-- No Bank --</option>
                ${options}
                <option value="new">+ Create New Bank</option>
              </select>
            </div>
            <div id="newBankFields" hidden>
              <div class="form-group">
                <label for="bankName">New Bank Name</label>
                <input type="text" id="bankName" name="bank_name" placeholder="e.g., Chase, Capital One">
              </div>
              <div class="form-group">
                <label for="bankUrl">Bank Login URL</label>
                <input type="url" id="bankUrl" name="bank_url" placeholder="https://www.mybank.com/login">
              </div>
            </div>
          </fieldset>`;
}

// Either setting works alone; neither rewrites a stored transaction (#2686).
function renderImportFields(categories: CategoryWithPath[]): string {
  return `
          <fieldset class="account-import-fields" data-testid="account-import-fields">
            <legend>Imports</legend>
            <div class="account-checkbox-row">
              <input type="checkbox" id="accountAutoReconcile" name="auto_reconcile" value="true" aria-describedby="accountAutoReconcileHint">
              <label for="accountAutoReconcile">Skip Needs Review</label>
            </div>
            <p class="account-form-hint" id="accountAutoReconcileHint">Its transactions, past and new, count as reviewed, so they stay out of Needs Review. For accounts you only keep a record of, like a 401k.</p>
            <div class="form-group">
              <label for="accountDefaultCategory">Default category</label>
              <select id="accountDefaultCategory" name="default_category_id" aria-describedby="accountDefaultCategoryHint" data-searchable>
                <option value="">None</option>
                ${generateCategoryOptions({ categories: categories.filter((c) => !isUncategorized(c.name)), valueBy: "id" })}
              </select>
              <p class="account-form-hint" id="accountDefaultCategoryHint">New imports that no rule and no bank category files get this one. Transactions already here keep theirs.</p>
            </div>
          </fieldset>`;
}

function generateAccountModal(banks: Bank[] | undefined, loanPaymentChoices: LoanPaymentChoice[], categories: CategoryWithPath[], ownedAssets?: OwnedAssetChoice[]): string {
  return createModal({
    id: "accountModal",
    className: "account-dialog",
    title: "Create Account",
    titleId: "modalTitle",
    formId: "accountForm",
    submitAttributes: { id: "saveButton" },
    cancelAttributes: { id: "closeAccountModalBtn", "data-action": "account-modal-cancel" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "modalTitle", "data-testid": "account-dialog" },
    content: `
        <form id="accountForm">
          <input type="hidden" id="accountId" name="id">
          <div class="form-group">
            <label for="accountName">Account Name</label>
            <input type="text" id="accountName" name="name" required placeholder="e.g., Chase Checking">
          </div>
          ${renderTypeChoices()}
          ${renderLoanFields(loanPaymentChoices, ownedAssets)}
          ${renderImportFields(categories)}
          ${renderBankFields(banks)}
        </form>`,
  });
}

function renderDeleteAccountDialog(): string {
  return createModal({
    id: "deleteAccountModal",
    title: "Delete account",
    titleId: "deleteAccountTitle",
    size: "small",
    formId: "deleteAccountForm",
    submitButtonText: "Delete account",
    submitVariant: "danger",
    submitAttributes: { "data-testid": "delete-account-submit" },
    cancelAttributes: { "data-action": "cancel-delete-account" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "deleteAccountTitle", "data-testid": "delete-account-dialog" },
    content: `
      <form id="deleteAccountForm" data-testid="delete-account-form">
        <input type="hidden" name="account_id">
        <p>Delete <strong data-testid="delete-account-name"></strong>? Its statements and bank link go with it. This can't be undone.</p>
      </form>`,
  });
}

export interface AccountDialogsData {
  banks?: Bank[];
  loanPaymentChoices: LoanPaymentChoice[];
  today: string;
  /** Default category choices for Create/Edit (#2686) */
  categories: CategoryWithPath[];
  /** Owned things a loan can pay for (#2737) */
  ownedAssetChoices?: OwnedAssetChoice[];
}

export function renderAccountDialogs({ banks, loanPaymentChoices, today, categories, ownedAssetChoices }: AccountDialogsData): string {
  return `${generateAccountModal(banks, loanPaymentChoices, categories, ownedAssetChoices)}
    ${renderCloseAccountDialog(today)}
    ${renderDeleteAccountDialog()}`;
}

/** The fields of Create/Edit and Add a statement; .account-dialog sits on each dialog's root */
export function getAccountDialogStyles(): string {
  return `
      ${getClosedAccountsStyles()}
      .account-dialog .form-group { margin-bottom: var(--space-4); }
      .account-dialog .form-group label { display: block; margin-bottom: var(--space-2); font-weight: 600; color: var(--text); }
      .account-dialog .form-group input, .account-dialog .form-group select, .account-dialog .form-group textarea {
        width: 100%;
        box-sizing: border-box;
        padding: var(--space-2);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        font-size: var(--text-base);
      }
      .account-type-choices,
      .account-loan-fields,
      .account-import-fields,
      .account-bank-fields { border: 0; margin: 0 0 var(--space-4); padding: 0; min-width: 0; }
      .account-type-choices { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
      .account-type-choices legend,
      .account-loan-fields legend,
      .account-import-fields legend,
      .account-bank-fields legend { font-weight: 600; color: var(--text); margin-bottom: var(--space-2); padding: 0; }
      .account-type-choice { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); cursor: pointer; }
      .account-import-fields,
      .account-bank-fields { border-top: 1px solid var(--surface-sunken); padding-top: var(--space-3); }
      .account-checkbox-row { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); }
      .account-checkbox-row label { font-weight: 600; color: var(--text); cursor: pointer; }
      .account-form-hint { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
  `;
}
