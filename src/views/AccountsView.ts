/** Accounts (#2469): what the household is worth today, then one compact row per account, grouped by kind */

import { AccountType, UnlinkedAccountName } from "../models/Account";
import type { AccountsPageData } from "../models/AccountsPage";
import { Bank } from "../models/Bank";
import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { renderHoldings, getHoldingsStyles } from "./components/Holdings";
import type { InvestmentHolding } from "../models/InvestmentHolding";
import { getAddAccountStyles, renderAddAccount } from "./components/AddAccount";
import type { LoanPaymentChoice } from "../services/LoanService";
import type { CategoryWithPath } from "../models/Category";
import { getAccountDialogStyles, renderAccountDialogs, type OwnedAssetChoice } from "./accounts/AccountDialogs";
import { getAccountsListStyles, renderAccountsAnswer, renderAccountsBar, renderAccountsResults } from "./accounts/AccountsList";
import { getRowMenuStyles } from "./components/RowMenu";
import { getOwnedGroupStyles, renderOwnedGroup } from "./accounts/OwnedGroup";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { getCompactRowStyles } from "./components/TransactionsPageRow";

interface AccountsViewData {
  page: AccountsPageData;
  banks?: Bank[];
  message?: string;
  messageType?: "success" | "error" | "info";
  fromImport?: boolean;
  /** Names transactions store that no account has (#1779). */
  unlinkedAccounts?: UnlinkedAccountName[];
  /** The positions each investment account's bank lists (#2420). */
  holdings?: InvestmentHolding[];
  /** Add account links SimpleFIN's mapping once connected, its connect flow before (#1294). */
  simpleFinConnected?: boolean;
  /** Import's manual add lands here with the Create Account dialog open (#1294). */
  openCreate?: boolean;
  /** Recurring cash plan items a loan can name as its payment (#1892). */
  loanPaymentChoices?: LoanPaymentChoice[];
  /** Create/Edit's default category choices (#2686) */
  categories?: CategoryWithPath[];
  /** Owned things a loan can pay for (#2737) */
  ownedAssetChoices?: OwnedAssetChoice[];
}

// With no accounts yet, Seed from Transactions does this in one click (#1779).
function renderUnlinkedAccountsNotice(unlinked: UnlinkedAccountName[] = [], hasAccounts: boolean): string {
  if (unlinked.length === 0 || !hasAccounts) return "";
  const total = unlinked.reduce((sum, u) => sum + u.count, 0);
  const what = unlinked.length === 1 ? "an account" : "accounts";
  const lead = total === 1
    ? `1 transaction names ${what} you don't have yet:`
    : `${total.toLocaleString("en-US")} transactions name ${what} you don't have yet:`;
  const items = unlinked
    .map((u) => {
      const name = escapeHtml(u.name);
      const count = `${u.count.toLocaleString("en-US")} transaction${u.count === 1 ? "" : "s"}`;
      return `<li class="unlinked-account">${name} · ${count}
        <button type="button" class="btn btn-secondary btn-sm" data-action="create-unlinked-account"
          data-name="${name}" aria-label="Create cash account ${name}">Create cash account</button></li>`;
    })
    .join("");
  return `<div class="alert alert-info unlinked-accounts-notice" data-testid="unlinked-accounts-notice">
      ${lead}
      <ul class="unlinked-accounts-list">${items}</ul>
    </div>`;
}

/** Get account type display name */
export function getAccountTypeLabel(type: AccountType): string {
  switch (type) {
    case AccountType.CASH:
      return "Cash";
    case AccountType.CREDIT:
      return "Credit";
    case AccountType.INVESTMENT:
      return "Investment";
    default:
      return type;
  }
}

function getAccountsPageStyles(): string {
  return `
    <style>
      ${getTransactionRowStyles()}
      ${getCompactRowStyles()}
      ${getRowMenuStyles()}
      ${getAccountsListStyles()}
      ${getOwnedGroupStyles()}
      ${getHoldingsStyles()}
      ${getAddAccountStyles()}
      ${getAccountDialogStyles()}
      .accounts-page { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) 0; min-width: 0; }
      .unlinked-accounts-list {
        list-style: none;
        margin: var(--space-2) 0 0;
        padding: 0;
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2) var(--space-4);
      }
      .unlinked-account { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; overflow-wrap: anywhere; }
      .accounts-empty-first { text-align: center; padding: var(--space-6) var(--space-4); color: var(--text-muted); }
      .accounts-empty-first p { margin: 0 0 var(--space-3); }
      .accounts-empty-first .add-account-panel { right: auto; left: 50%; transform: translateX(-50%); text-align: left; }
    </style>
  `;
}

function renderFirstAccount(simpleFinConnected: boolean): string {
  return `<div class="card accounts-empty-first" data-testid="accounts-first">
      <p>Add your first account, from your bank through SimpleFIN or by hand, to start tracking your money.</p>
      ${renderAddAccount({ id: "accounts-empty", simpleFinConnected, manualInPlace: true, primary: true })}
    </div>`;
}

function renderFromImport(data: AccountsViewData): string {
  if (!data.fromImport || !data.page.hasAccounts) return "";
  return `<div class="alert alert-info">
      Your account is ready.
      <a href="/api/bank-import" hx-get="/api/bank-import" hx-target="#main" hx-push-url="true" data-testid="continue-import">Continue import</a>
    </div>`;
}

function holdingsOf(holdings: InvestmentHolding[] = []): (accountId: number) => string {
  return (accountId) => renderHoldings(accountId, holdings.filter((h) => h.accountId === accountId));
}

function renderAccountsBody(data: AccountsViewData): string {
  const { page } = data;
  if (!page.hasAccounts) return renderFirstAccount(data.simpleFinConnected === true);
  return `${renderAccountsAnswer(page.answer)}
      ${renderOwnedGroup(page.owned)}
      ${renderAccountsBar(page, data.simpleFinConnected === true)}
      ${renderUnlinkedAccountsNotice(data.unlinkedAccounts, page.hasAccounts)}
      ${renderAccountsResults(page, holdingsOf(data.holdings))}`;
}

export function generateAccountsView(data: AccountsViewData): string {
  const message = data.message ? `<div class="alert alert-${data.messageType || "info"}">${escapeHtml(data.message)}</div>` : "";
  const content = `
    ${getAccountsPageStyles()}
    <div class="accounts-page accounts-management" data-controller="accounts" data-testid="accounts-page"${data.fromImport ? ' data-from="import"' : ""}${data.openCreate ? ' data-open-create="true"' : ""}>
      ${message}
      ${renderFromImport(data)}
      ${renderAccountsBody(data)}
    </div>

    ${renderAccountDialogs({ banks: data.banks, loanPaymentChoices: data.loanPaymentChoices ?? [], today: data.page.today, categories: data.categories ?? [], ownedAssetChoices: data.ownedAssetChoices })}

        <script src="/focus-trap.js"></script>
        <script src="/accounts-controller.js"></script>
        <script src="/add-account-controller.js"></script>
        <script src="/owned-assets-controller.js"></script>
  `;

  return wrapWithNavigation("Accounts", content, "accounts");
}
