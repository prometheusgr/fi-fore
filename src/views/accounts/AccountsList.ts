/** Accounts A1 (#2469): the answer card, the top bar, Show chips and one compact row per account, grouped by kind */

import {
  ACCOUNTS_PATH,
  ACCOUNT_KIND_LABELS,
  ACCOUNT_SHOWS,
  ACCOUNT_SHOW_LABELS,
  AccountFact,
  AccountGroupData,
  AccountKind,
  AccountRowData,
  AccountShow,
  AccountsAnswer,
  AccountsPageData,
  accountsPageUrl,
} from "../../models/AccountsPage";
import { accountPageUrl, accountStatementsUrl } from "../../models/AccountPage";
import { escapeHtml, formatMoney, jsonAttr } from "../BaseView";
import { formatDateLocal, formatShortDate } from "../../utils/dateUtils";
import { renderRowMenu, rowMenuItem } from "../components/RowMenu";
import { RowIconName, renderRowIcon } from "../components/RowIcons";
import { addHistoryUrl } from "../components/HistoryRange";
import { renderAddAccount } from "../components/AddAccount";

export const ACCOUNT_RESULTS_ID = "account-results";

// RowIcons' card glyph is named for the Loans category, so cards use "loans" and loans the house.
export const KIND_ICONS: Record<AccountKind, RowIconName> = { cash: "bank", cards: "loans", loans: "home", investment: "investments" };
const TAG_ICONS: Record<string, RowIconName> = { good: "check", info: "noPlan", attention: "noPlan" };

export function htmxLink(href: string, attributes: string, label: string): string {
  const url = escapeHtml(href);
  return `<a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" ${attributes}>${label}</a>`;
}

// Whole dollars at a glance, cents in the tooltip (UX.md › Money).
function wholeMoney(amount: number, testId = ""): string {
  const id = testId ? ` data-testid="${testId}"` : "";
  return `<span class="num" title="${escapeHtml(formatMoney(amount))}"${id}>${formatMoney(amount, { whole: true })}</span>`;
}

function renderAnswerFacts(answer: AccountsAnswer): string {
  return answer.facts
    .map(
      (fact) => `<div class="accounts-fact" data-testid="accounts-fact-${fact.kind}"><dt>${escapeHtml(fact.label)}</dt><dd class="accounts-fact-total">${wholeMoney(fact.total)}</dd><dd class="accounts-fact-note">${escapeHtml(fact.note)}</dd></div>`,
    )
    .join("");
}

// What net worth is made of, once something owned counts in it (#2501).
function renderOwnedNote(answer: AccountsAnswer): string {
  if (!answer.facts.some((fact) => fact.kind === "owned")) return "";
  return `<p class="accounts-owned-note" data-testid="accounts-owned-note">Money ${wholeMoney(answer.money)} and what you own ${wholeMoney(answer.owned)}, less ${wholeMoney(answer.owe)} owed. What you own counts at the values you entered.</p>`;
}

export function renderAccountsAnswer(answer: AccountsAnswer): string {
  return `<section class="card accounts-answer" aria-label="Accounts today" data-testid="accounts-answer">
      <h2 class="accounts-answer-head" data-testid="accounts-answer-head">You own ${wholeMoney(answer.own, "accounts-own")} and owe ${wholeMoney(answer.owe, "accounts-owe")}. Net worth today: ${wholeMoney(answer.netWorth, "accounts-net-worth")}.</h2>
      <dl class="accounts-facts">${renderAnswerFacts(answer)}</dl>
      ${renderOwnedNote(answer)}
    </section>`;
}

function renderMore(): string {
  const items = [
    rowMenuItem(`data-action="seed-accounts" data-testid="accounts-seed"`, "Seed from Transactions"),
    htmxLink("/api/live-connections", `class="row-menu-item" role="menuitem" data-testid="accounts-bank-connections"`, "SimpleFIN connection"),
  ];
  return renderRowMenu(items, { html: "⋯", label: "More account actions", className: "btn btn-secondary accounts-more" });
}

export function renderAccountsBar(data: AccountsPageData, simpleFinConnected: boolean): string {
  return `<div id="accounts-bar" class="accounts-bar" data-testid="accounts-bar">
      <form id="accounts-search-form" class="accounts-search-form" role="search" aria-label="Accounts"
        hx-get="${ACCOUNTS_PATH}" hx-target="#${ACCOUNT_RESULTS_ID}" hx-select="#${ACCOUNT_RESULTS_ID}" hx-swap="outerHTML" hx-push-url="true"
        hx-trigger="submit, accounts-apply" hx-sync="this:replace">
        <input type="hidden" name="show" value="${data.show}">
        <input type="search" name="q" class="form-input accounts-search" value="${escapeHtml(data.q)}" placeholder="Search accounts" aria-label="Search accounts" autocomplete="off" data-action="accounts-search" data-testid="accounts-search">
      </form>
      ${renderAddAccount({ id: "accounts", simpleFinConnected, manualInPlace: true, primary: true })}
      ${renderMore()}
    </div>`;
}

function showChip(show: AccountShow, data: AccountsPageData): string {
  return `<button type="button" class="btn btn-secondary btn-sm segment" data-action="accounts-show" data-testid="accounts-show-${show}" data-show="${show}" aria-pressed="${show === data.show}">${ACCOUNT_SHOW_LABELS[show]} <span class="segment-count">${data.counts[show]}</span></button>`;
}

function renderShowChips(data: AccountsPageData): string {
  return `<div class="segmented accounts-show" role="group" aria-label="Show" data-testid="accounts-show">${ACCOUNT_SHOWS.map((show) => showChip(show, data)).join("")}</div>`;
}

export function renderTag(row: AccountRowData): string {
  if (!row.tag) return "";
  return `<span class="txn-row-tag is-${row.tag.tone}" data-testid="account-tag-${row.id}">${renderRowIcon(TAG_ICONS[row.tag.tone])}${escapeHtml(row.tag.text)}</span>`;
}

function renderFact(fact: AccountFact): string {
  if (!fact.href) return `<span data-testid="${fact.testId}">${escapeHtml(fact.text)}</span>`;
  return htmxLink(fact.href, `data-testid="${fact.testId}"`, `${escapeHtml(fact.text)} ›`);
}

function renderCheck(row: AccountRowData): string {
  const name = escapeHtml(`Check ${row.name}`);
  if (!row.check) return "";
  const href = row.check.kind === "transactions" ? row.check.href : accountStatementsUrl(row.id);
  return htmxLink(href, `class="btn btn-primary btn-sm" aria-label="${name}" data-testid="account-check-${row.id}"`, "Check");
}

function deleteItem(row: AccountRowData): string {
  const attributes = `data-action="account-delete" data-testid="account-delete"`;
  if (!row.deleteBlocked) return rowMenuItem(attributes, `${renderRowIcon("ban")} Delete`);
  return rowMenuItem(`${attributes} aria-disabled="true"`, `${renderRowIcon("ban")} Delete <span class="row-menu-reason">${escapeHtml(row.deleteBlocked)}</span>`);
}

function historyItem(row: AccountRowData): string {
  return htmxLink(addHistoryUrl(row.id), `class="row-menu-item" role="menuitem" data-testid="account-add-history-${row.id}"`, `${renderRowIcon("clock")} Import older history`);
}

// Statements live on the account's own page (#2470).
function statementsItem(row: AccountRowData): string {
  return htmxLink(accountStatementsUrl(row.id), `class="row-menu-item" role="menuitem" data-testid="account-statements"`, `${renderRowIcon("calendar")} Statements`);
}

function openActions(row: AccountRowData): string[] {
  return [
    rowMenuItem(`data-action="account-edit" data-testid="account-edit" aria-haspopup="dialog"`, `${renderRowIcon("tag")} Edit`),
    ...(row.transactionCount > 0 ? [historyItem(row)] : []),
    rowMenuItem(`data-action="close-account" data-testid="account-close" aria-haspopup="dialog"`, `${renderRowIcon("close")} Close`),
    deleteItem(row),
  ];
}

/** What an account's ⋯ holds beyond Statements: the list's row and the account's page share it (#2470) */
export function accountActionItems(row: AccountRowData): string[] {
  return row.closedOn === null ? openActions(row) : [deleteItem(row)];
}

function rowMenu(row: AccountRowData): string {
  const items = [statementsItem(row), ...accountActionItems(row)];
  return renderRowMenu(items, { html: "⋯", label: `Other actions for ${row.name}`, className: "txn-row-more" });
}

function closedWords(row: AccountRowData, today: string): string {
  const day = row.closedOn ?? "";
  return escapeHtml(`Closed ${day.slice(0, 4) === today.slice(0, 4) ? formatShortDate(day) : formatDateLocal(day)}`);
}

function rowAttributes(row: AccountRowData): string {
  return `class="account-row" data-testid="account-row" data-account-id="${row.id}" data-account-name="${escapeHtml(row.name)}" data-account="${jsonAttr(row.edit)}"`;
}

function nameLink(row: AccountRowData): string {
  return htmxLink(accountPageUrl(row.id), `class="account-row-title" data-testid="account-name-${row.id}"`, escapeHtml(row.name));
}

function renderOpenRow(row: AccountRowData, extras: string): string {
  const facts = row.facts.map(renderFact).join("") + extras;
  return `<li ${rowAttributes(row)}>
      <span class="txn-row-icon" aria-hidden="true">${renderRowIcon(KIND_ICONS[row.kind])}</span>
      <div class="account-row-name">${nameLink(row)}${renderTag(row)}</div>
      <div class="account-row-facts">${facts}</div>
      <div class="account-row-balance num" data-testid="account-balance-${row.id}">${formatMoney(row.balance)}</div>
      <div class="account-row-check">${renderCheck(row)}</div>
      <div class="account-row-more">${rowMenu(row)}</div>
    </li>`;
}

function renderClosedRow(row: AccountRowData, today: string): string {
  const reopen = `<button type="button" class="btn btn-secondary btn-sm" data-action="reopen-account" data-testid="account-reopen-${row.id}">Reopen</button>`;
  return `<li ${rowAttributes(row)} data-closed="true">
      <span class="txn-row-icon" aria-hidden="true">${renderRowIcon(KIND_ICONS[row.kind])}</span>
      <div class="account-row-name">${nameLink(row)}</div>
      <div class="account-row-facts"><span data-testid="account-closed-on-${row.id}">${closedWords(row, today)}</span>${row.facts.slice(0, 1).map(renderFact).join("")}</div>
      <div class="account-row-balance num">${formatMoney(row.balance)}</div>
      <div class="account-row-check">${reopen}</div>
      <div class="account-row-more">${rowMenu(row)}</div>
    </li>`;
}

function renderGroup(group: AccountGroupData, extrasOf: (accountId: number) => string): string {
  return `<section class="accounts-group" data-testid="accounts-group-${group.kind}" aria-label="${escapeHtml(group.label)}">
      <h3 class="accounts-group-head">${escapeHtml(group.label)} <span class="accounts-group-count">${group.rows.length}</span><span class="accounts-group-total">${wholeMoney(group.total)}</span></h3>
      <ul class="account-rows">${group.rows.map((row) => renderOpenRow(row, extrasOf(row.id))).join("")}</ul>
    </section>`;
}

function renderClosedGroup(data: AccountsPageData): string {
  if (data.closed.length === 0) return "";
  const open = data.show === "closed" ? " open" : "";
  return `<details class="accounts-group accounts-closed" data-testid="accounts-section-closed"${open}>
      <summary class="accounts-group-head">Closed <span class="accounts-group-count">${data.closed.length}</span><span class="accounts-group-note">not in today's cash or net worth</span></summary>
      <ul class="account-rows">${data.closed.map((row) => renderClosedRow(row, data.today)).join("")}</ul>
    </details>`;
}

function emptyWords(data: AccountsPageData): string {
  if (data.q) return `No account matches \u201c${escapeHtml(data.q)}\u201d.`;
  if (data.show === "needs-look") return "Every account matches its bank and statements.";
  return `No ${ACCOUNT_SHOW_LABELS[data.show].toLowerCase()} accounts.`;
}

function renderLoansEmptyState(data: AccountsPageData): string {
  const showAll = data.show === "all" || data.show === "loans";
  if (!showAll || !data.hasAccounts || data.q) return "";
  if (data.groups.some((g) => g.kind === "loans")) return "";
  return `<section class="accounts-group accounts-group-empty" data-testid="loans-empty-state" aria-label="Loans">
      <h3 class="accounts-group-head">${escapeHtml(ACCOUNT_KIND_LABELS.loans)}</h3>
      <div class="accounts-empty-prompt">
        <span>${renderRowIcon(KIND_ICONS.loans)}</span>
        <p>Track a mortgage, car loan or student loan to see its payoff and rate.</p>
        <button type="button" class="btn btn-secondary btn-sm" data-action="add-loan" data-testid="add-loan">Add a loan</button>
      </div>
    </section>`;
}

export function renderAccountsResults(data: AccountsPageData, extrasOf: (accountId: number) => string = () => ""): string {
  const groups = data.groups.map((group) => renderGroup(group, extrasOf)).join("") + renderLoansEmptyState(data) + renderClosedGroup(data);
  const list = groups
    ? `<div class="card accounts-list" data-testid="accounts-list">${groups}</div>`
    : `<p class="card accounts-empty" data-testid="accounts-empty">${emptyWords(data)}</p>`;
  return `<div id="${ACCOUNT_RESULTS_ID}" class="accounts-results" data-reload-url="${escapeHtml(accountsPageUrl({ show: data.show, q: data.q }))}">
      ${renderShowChips(data)}
      ${list}
    </div>`;
}

export function getAccountsListStyles(): string {
  return `
    .accounts-answer { display: grid; gap: var(--space-3); padding: var(--space-4); }
    .accounts-answer-head { margin: 0; font-size: var(--text-xl); line-height: 1.3; }
    .accounts-answer-head .num { white-space: nowrap; }
    .accounts-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--space-2); margin: 0; }
    .accounts-fact { display: flex; flex-direction: column; gap: 2px; padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); min-width: 0; }
    .accounts-fact dt { font-size: var(--text-xs); font-weight: 700; color: var(--text-muted); }
    .accounts-fact dd { margin: 0; }
    .accounts-fact-total { font-size: var(--text-lg); font-weight: 700; }
    .accounts-fact-note { font-size: var(--text-xs); color: var(--text-muted); overflow-wrap: anywhere; }
    .accounts-owned-note { margin: 0; font-size: var(--text-sm); color: var(--text-muted); overflow-wrap: anywhere; }
    .accounts-owned-note .num { white-space: nowrap; }
    .accounts-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .accounts-bar .form-input, .accounts-bar .add-account > .btn, .accounts-more { box-sizing: border-box; min-height: var(--target-min); margin: 0; }
    .accounts-search-form { display: flex; flex: 1 1 14rem; min-width: 0; margin: 0; }
    .accounts-search { flex: 1; min-width: 0; width: auto; }
    .accounts-more { min-width: var(--target-min); }
    .accounts-results { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .segmented.accounts-show { flex-wrap: wrap; gap: var(--space-1); }
    .segmented.accounts-show .segment { border-radius: 999px; }
    .accounts-show .segment-count { font-weight: 400; color: inherit; }
    .accounts-list { padding: 0; min-width: 0; }
    .accounts-empty { margin: 0; padding: var(--space-3) var(--space-4); color: var(--text-muted); }
    .accounts-empty-prompt { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px dashed var(--border); border-radius: var(--card-radius); margin: var(--space-2) var(--space-3); }
    .accounts-empty-prompt p { flex: 1; margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
    .accounts-empty-prompt .txn-row-svg { width: 24px; height: 24px; color: var(--text-muted); flex: none; }
    .accounts-empty-prompt .btn { white-space: nowrap; }
    @media (max-width: 767.98px) { .accounts-empty-prompt { flex-wrap: wrap; } .accounts-empty-prompt .btn { width: 100%; } }
    .accounts-group + .accounts-group { border-top: 1px solid var(--border); }
    .accounts-group-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); margin: 0; padding: var(--space-2) var(--space-3); background: var(--page-bg); font-size: var(--text-base); font-weight: 700; }
    .accounts-group-count, .accounts-group-note { font-weight: 400; font-size: var(--text-sm); color: var(--text-muted); }
    .accounts-group-total { margin-left: auto; }
    .accounts-list .accounts-group-head { margin: 0; }
    summary.accounts-group-head { cursor: pointer; }
    .account-rows { list-style: none; margin: 0; padding: 0; }
    .account-row {
      display: grid;
      grid-template-columns: var(--txn-row-icon-size, 40px) minmax(0, 1.5fr) minmax(0, 1.3fr) minmax(7rem, auto) minmax(4.5rem, auto) var(--target-min);
      grid-template-areas: "icon name facts balance check more";
      align-items: center;
      gap: var(--space-1) var(--space-3);
      padding: var(--space-2) var(--space-3);
      border-top: 1px solid var(--border);
    }
    .account-row .txn-row-icon { grid-area: icon; }
    .account-row-name { grid-area: name; display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); min-width: 0; }
    .account-row-title { font-weight: 700; overflow-wrap: anywhere; color: var(--text); text-decoration: none; }
    .account-row-title:hover, .account-row-title:focus-visible { color: var(--accent); text-decoration: underline; }
    .account-row-facts { grid-area: facts; display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: var(--text-sm); color: var(--text-muted); overflow-wrap: anywhere; }
    .account-row-facts a { color: var(--accent); }
    .account-row-balance { grid-area: balance; text-align: right; font-weight: 700; white-space: nowrap; }
    .account-row-check { grid-area: check; display: flex; justify-content: flex-end; }
    .account-row-more { grid-area: more; display: flex; justify-content: flex-end; }
    .account-row .txn-row-tag { display: inline-flex; align-items: center; gap: var(--space-1); }
    .account-row .txn-row-tag .txn-row-svg { width: 14px; height: 14px; flex: none; }
    .account-row > .undo-notice { grid-column: 1 / -1; }
    .row-menu-item[aria-disabled="true"] { color: var(--text-muted); cursor: not-allowed; flex-wrap: wrap; white-space: normal; }
    .row-menu-reason { font-size: var(--text-xs); color: var(--text-muted); }
    @media (max-width: 999.98px) {
      .accounts-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 767.98px) {
      .account-row {
        grid-template-columns: 36px minmax(0, 1fr) auto;
        grid-template-areas: "icon name balance" "icon facts more" "icon check check";
        align-items: start;
      }
      .account-row .txn-row-icon { --txn-row-icon-size: 36px; }
      .account-row-check { justify-content: flex-start; }
      .account-row-check:empty { display: none; }
      .account-row-check .btn, .account-row-more .txn-row-more, .account-row .row-menu-item { min-height: 44px; }
      .account-row .row-menu { position: static; }
      .account-row .row-menu-list { left: var(--space-3); right: var(--space-3); top: auto; }
      .account-row { position: relative; }
      .accounts-bar .add-account { flex: 1 1 auto; }
    }
  `;
}
