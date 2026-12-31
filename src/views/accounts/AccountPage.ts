/** An account's own page (#2470, design A1): the reading, four facts, its statements and its latest transactions */

import {
  ACCOUNT_LOAN_ID,
  ACCOUNT_STATEMENTS_ID,
  accountPageUrl,
  type AccountGrowthSection,
  type AccountLoanSection,
  type AccountPageData,
  type AccountPageFact,
  type AccountStatementRow,
  type LoanPayoffYear,
} from "../../models/AccountPage";
import type { InvestmentHolding } from "../../models/InvestmentHolding";
import type { LoanPaymentChoice } from "../../services/LoanService";
import { escapeHtml, formatMoney, jsonAttr, wrapWithNavigation } from "../BaseView";
import { createModal } from "../components/Modal";
import { ACCOUNT_GROWTH_RATE_MAX } from "../../models/AccountGrowth";
import { getHoldingsStyles, renderHoldings } from "../components/Holdings";
import { renderRowIcon } from "../components/RowIcons";
import { getRowMenuStyles, renderRowMenu } from "../components/RowMenu";
import { getTransactionRowStyles } from "../components/TransactionRow";
import { getCompactRowStyles, renderTransactionsPageGlanceRow, type TransactionsPageRow } from "../components/TransactionsPageRow";
import { generateForecastForm, type ForecastFormOptions } from "../components/ForecastForm";
import { getAccountDialogStyles, renderAccountDialogs, type OwnedAssetChoice } from "./AccountDialogs";
import { getCardSectionStyles, renderCardSection } from "./CardSection";
import { getPaidForStyles, renderPaidFor } from "./PaidFor";
import { KIND_ICONS, accountActionItems, htmxLink, renderTag } from "./AccountsList";

import type { CategoryWithPath } from "../../models/Category";

export interface AccountPageViewData {
  page: AccountPageData;
  /** The latest few, on the shared Transactions row */
  rows: TransactionsPageRow[];
  holdings: InvestmentHolding[];
  /** Recurring cash plan items a loan can name as its payment, for Edit */
  loanPaymentChoices: LoanPaymentChoice[];
  /** Edit's default category choices (#2686) */
  categories?: CategoryWithPath[];
  /** The plan item form a card's Plan this payment opens (#2471) */
  forecastForm?: ForecastFormOptions;
  /** Owned things a loan can pay for (#2737) */
  ownedAssetChoices?: OwnedAssetChoice[];
}

function renderFact(fact: AccountPageFact): string {
  const tone = fact.tone ? ` is-${fact.tone}` : "";
  const note = fact.note ? `<dd class="account-fact-note">${escapeHtml(fact.note)}</dd>` : "";
  return `<div class="account-fact${tone}" data-testid="${fact.testId}"><dt>${escapeHtml(fact.label)}</dt><dd class="account-fact-value num">${escapeHtml(fact.value)}</dd>${note}</div>`;
}

// On a card's page Plan this payment is the primary, so Check steps back to secondary.
function renderCheck(page: AccountPageData): string {
  const { row } = page;
  if (row.check?.kind !== "transactions") return "";
  const kind = page.card ? "btn-secondary" : "btn-primary";
  return htmxLink(row.check.href, `class="btn ${kind} btn-sm" data-testid="account-check-${row.id}"`, "Check the transactions");
}

function renderPlanPayment(page: AccountPageData): string {
  if (!page.card) return "";
  const { plan } = page.card;
  const amount = plan.amount === null ? "" : ` data-amount="${plan.amount}"`;
  return `<button type="button" class="btn btn-primary btn-sm" data-action="plan-card-payment" data-month="${escapeHtml(plan.month)}"${amount} data-notes="${escapeHtml(plan.notes)}" data-card-account-id="${plan.cardAccountId}" aria-haspopup="dialog" data-testid="plan-card-payment">Plan this payment</button>`;
}

function renderReopen(page: AccountPageData): string {
  if (page.row.closedOn === null) return "";
  return `<button type="button" class="btn btn-secondary btn-sm" data-action="reopen-account" data-testid="account-reopen-${page.row.id}">Reopen</button>`;
}

function renderMenu(page: AccountPageData): string {
  return renderRowMenu(accountActionItems(page.row), { html: "⋯", label: `Other actions for ${page.row.name}`, className: "btn btn-secondary btn-sm account-more" });
}

function renderHistory(page: AccountPageData): string {
  if (!page.history) return "";
  return `<p class="account-history-line" data-testid="account-history">${renderRowIcon("clock")} History ${escapeHtml(page.history)}</p>`;
}

const PENCIL = '<svg class="account-growth-pencil" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

// The rate reads as a fact on a button; its pencil opens a labelled field in place, blank for the default (#2580).
function renderGrowth(growth: AccountGrowthSection | null): string {
  if (!growth) return "";
  const own = growth.own === null ? "" : String(growth.own);
  return `<form class="account-growth" data-testid="account-growth" data-default="${growth.isDefault}" novalidate>
      <button type="button" class="account-growth-show" data-action="growth-edit" aria-expanded="false" aria-controls="account-growth-edit">Grows <b>${escapeHtml(growth.words)}</b>${PENCIL}<span class="sr-only">, change</span></button>
      <div class="account-growth-edit" id="account-growth-edit" hidden>
        <label for="accountGrowthRate">Grows</label>
        <input id="accountGrowthRate" class="form-input account-growth-input" type="number" name="growth_rate" value="${escapeHtml(own)}" step="0.1" inputmode="decimal" min="0" max="${ACCOUNT_GROWTH_RATE_MAX}" placeholder="${growth.defaultRate}" aria-describedby="accountGrowthHint">
        <span class="account-growth-unit">% a year</span>
        <button type="submit" class="btn btn-primary btn-sm" data-testid="growth-save">Save</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="growth-cancel">Cancel</button>
        <p class="account-form-hint account-growth-hint" id="accountGrowthHint">Leave it blank for the default for ${escapeHtml(growth.kindWords)}, ${escapeHtml(String(growth.defaultRate))}% a year.</p>
        <div class="account-growth-error" data-testid="account-growth-error"></div>
      </div>
    </form>`;
}

function renderAnswer(page: AccountPageData, holdings: InvestmentHolding[]): string {
  const { row } = page;
  return `<section class="card account-answer" aria-label="${escapeHtml(row.name)} today" data-testid="account-answer">
      <div class="account-answer-top">
        <span class="txn-row-icon" aria-hidden="true">${renderRowIcon(KIND_ICONS[row.kind])}</span>
        <span class="account-kind" data-testid="account-kind">${escapeHtml(page.kindLabel)}</span>
        ${renderTag(row)}
        <span class="account-answer-actions">${renderCheck(page)}${renderPlanPayment(page)}${renderReopen(page)}${renderMenu(page)}</span>
      </div>
      <h2 class="account-reading" data-testid="account-reading">${escapeHtml(page.reading)}</h2>
      <dl class="account-facts">${page.facts.map(renderFact).join("")}</dl>
      ${renderGrowth(page.growth)}
      ${renderHistory(page)}
      ${renderHoldings(row.id, holdings)}
    </section>`;
}

// Each bar's slot in the chart's own units; the chart stretches to the card's width.
const PAYOFF_BAR_SLOT = 10;
const PAYOFF_BAR_WIDTH = 8;
const PAYOFF_CHART_HEIGHT = 100;

function payoffYearWords(year: LoanPayoffYear, separator: string): string {
  return `${year.year}${separator}${year.owed === 0 ? "paid off" : formatMoney(year.owed, { whole: true })}`;
}

// This year, the middle one and the payoff year: enough to read the slope without a label per bar.
function labelledYears(years: LoanPayoffYear[]): LoanPayoffYear[] {
  const picks = [0, Math.floor(years.length / 2), years.length - 1];
  return [...new Set(picks)].map((i) => years[i]);
}

function payoffBar(year: LoanPayoffYear, i: number, most: number): string {
  const height = most > 0 ? (year.owed / most) * PAYOFF_CHART_HEIGHT : 0;
  const x = i * PAYOFF_BAR_SLOT + (PAYOFF_BAR_SLOT - PAYOFF_BAR_WIDTH) / 2;
  const kind = i === 0 ? "is-now" : "is-plan";
  return `<rect class="${kind}" x="${x}" y="${PAYOFF_CHART_HEIGHT - height}" width="${PAYOFF_BAR_WIDTH}" height="${height}"><title>${escapeHtml(payoffYearWords(year, " · "))}</title></rect>`;
}

function renderPayoffChart(years: LoanPayoffYear[]): string {
  if (years.length === 0) return "";
  const most = Math.max(...years.map((y) => y.owed));
  const labelled = labelledYears(years);
  const label = `Owed at each year end: ${labelled.map((y) => payoffYearWords(y, " ")).join(", ")}`;
  const bars = years.map((year, i) => payoffBar(year, i, most)).join("");
  const labels = labelled.map((y) => `<span>${escapeHtml(payoffYearWords(y, " · "))}</span>`).join("");
  return `<svg class="account-payoff-chart" viewBox="0 0 ${years.length * PAYOFF_BAR_SLOT} ${PAYOFF_CHART_HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}" data-testid="account-payoff-chart">${bars}</svg>
      <p class="account-payoff-labels num" aria-hidden="true" data-testid="account-payoff-labels">${labels}</p>`;
}

function renderLoanTermsButton(loan: AccountLoanSection): string {
  const [kind, text] = loan.termsMissing ? ["btn-primary", "Add rate and payment"] : ["btn-secondary", "Change rate or payment"];
  return `<button type="button" class="btn ${kind} btn-sm" data-action="loan-terms-edit" aria-haspopup="dialog" data-testid="loan-terms-edit">${text}</button>`;
}

function renderLoan(page: AccountPageData): string {
  const { loan } = page;
  if (!loan) return "";
  return `<section class="card account-section account-loan" id="${ACCOUNT_LOAN_ID}" aria-labelledby="account-loan-title" data-testid="account-loan">
      <div class="account-section-head">
        <h3 id="account-loan-title">Payoff</h3>
        ${renderLoanTermsButton(loan)}
      </div>
      <div class="account-loan-body">
        <p class="account-payoff" data-testid="account-payoff">${escapeHtml(loan.payoff)}</p>
        ${renderPayoffChart(loan.years)}
      </div>
    </section>`;
}

function renderStatement(statement: AccountStatementRow, accountId: number): string {
  const undo = { account_id: accountId, statement_date: statement.date, balance: statement.balance, notes: statement.notes || null };
  const notes = statement.notes ? `<span class="account-statement-notes">${escapeHtml(statement.notes)}</span>` : "";
  return `<li class="account-statement" data-testid="account-statement" data-statement-id="${statement.id}" data-statement="${jsonAttr(undo)}">
      <span class="account-statement-date">${escapeHtml(statement.dateWords)}</span>
      ${notes}
      <span class="account-statement-balance num">${formatMoney(statement.balance)}</span>
      <button type="button" class="btn btn-secondary btn-sm" data-action="statement-delete" data-testid="statement-delete" aria-label="${escapeHtml(`Delete the ${statement.dateWords} statement`)}">Delete</button>
    </li>`;
}

function renderStatements(page: AccountPageData): string {
  const { row } = page;
  const work = row.check?.kind === "statements" ? "btn-primary" : "btn-secondary";
  const list = page.statements.length
    ? `<ul class="account-statement-list">${page.statements.map((s) => renderStatement(s, row.id)).join("")}</ul>`
    : `<p class="account-empty" data-testid="account-statements-empty">No statements yet.</p>`;
  return `<section class="card account-section" id="${ACCOUNT_STATEMENTS_ID}" aria-labelledby="account-statements-title" data-testid="account-statements-section">
      <div class="account-section-head">
        <h3 id="account-statements-title">Statements <span class="account-section-count">${page.statements.length}</span></h3>
        <button type="button" class="btn ${work} btn-sm" data-action="statement-add" aria-haspopup="dialog" data-testid="statement-add">Add a statement</button>
      </div>
      ${list}
    </section>`;
}

function renderLatest(page: AccountPageData, rows: TransactionsPageRow[]): string {
  const count = page.row.transactionCount;
  const all = count > 0 ? htmxLink(page.transactionsHref, `class="account-section-link" data-testid="account-all-transactions"`, `All ${count} in Transactions ›`) : "";
  const list = rows.length
    ? `<ul class="txn-row-list account-latest-list">${rows.map(renderTransactionsPageGlanceRow).join("")}</ul>`
    : `<p class="account-empty">No transactions yet.</p>`;
  return `<section class="card account-section" aria-labelledby="account-latest-title" data-testid="account-latest">
      <div class="account-section-head"><h3 id="account-latest-title">Latest transactions</h3>${all}</div>
      ${list}
    </section>`;
}

function renderStatementDialog(page: AccountPageData): string {
  return createModal({
    id: "statementModal",
    className: "account-dialog",
    title: "Add a statement",
    titleId: "statementModalTitle",
    size: "small",
    formId: "statementForm",
    submitButtonText: "Add statement",
    submitAttributes: { "data-testid": "statement-submit" },
    cancelAttributes: { "data-action": "cancel-statement" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "statementModalTitle", "data-testid": "statement-dialog" },
    content: `
      <form id="statementForm" data-testid="statement-form">
        <input type="hidden" name="account_id" value="${page.row.id}">
        <div class="form-group">
          <label for="statementDate">Statement date</label>
          <input type="date" id="statementDate" name="statement_date" max="${escapeHtml(page.today)}" required>
          <p class="account-form-hint" data-testid="statement-date-words" aria-live="polite"></p>
        </div>
        <div class="form-group">
          <label for="statementBalance">Balance on the statement</label>
          <input type="number" id="statementBalance" name="balance" step="0.01" inputmode="decimal" required>
          <p class="account-form-hint">${page.row.kind === "loans" ? "Enter the amount you owe; it will be stored as a negative balance." : "Enter what you owe as a negative number."}</p>
        </div>
        <div class="form-group">
          <label for="statementNotes">Note (optional)</label>
          <input type="text" id="statementNotes" name="notes">
        </div>
      </form>`,
  });
}

function rootAttributes(page: AccountPageData): string {
  const { row } = page;
  const url = accountPageUrl(row.id);
  return `class="accounts-page account-page" data-controller="accounts" data-page="account" data-testid="account-page" data-reload-url="${url}" data-account-id="${row.id}" data-account-name="${escapeHtml(row.name)}" data-account="${jsonAttr(row.edit)}"`;
}

function getAccountPageStyles(): string {
  return `
    <style>
      ${getTransactionRowStyles()}
      ${getCompactRowStyles()}
      ${getRowMenuStyles()}
      ${getHoldingsStyles()}
      ${getAccountDialogStyles()}
      ${getCardSectionStyles()}
      ${getPaidForStyles()}
      .account-page { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) 0; min-width: 0; }
      .account-answer { display: grid; gap: var(--space-3); padding: var(--space-4); min-width: 0; }
      .account-answer-top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; }
      .account-kind { font-weight: 700; color: var(--text-muted); }
      .account-answer-top .txn-row-tag { display: inline-flex; align-items: center; gap: var(--space-1); }
      .account-answer-top .txn-row-tag .txn-row-svg { width: 14px; height: 14px; flex: none; }
      .account-answer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-left: auto; }
      .account-more { min-width: var(--target-min); }
      .account-reading { margin: 0; font-size: var(--text-lg); line-height: 1.4; overflow-wrap: anywhere; }
      .account-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-2); margin: 0; }
      .account-fact { display: flex; flex-direction: column; gap: 2px; padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); min-width: 0; }
      .account-fact.is-attention { border-color: var(--attention); }
      .account-fact dt { font-size: var(--text-xs); font-weight: 700; color: var(--text-muted); }
      .account-fact dd { margin: 0; }
      .account-fact-value { font-size: var(--text-lg); font-weight: 700; }
      .account-fact-note { font-size: var(--text-xs); color: var(--text-muted); overflow-wrap: anywhere; }
      .account-fact.is-attention .account-fact-note { color: var(--text); }
      .account-growth { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0; font-size: var(--text-sm); }
      .account-growth-show { display: inline-flex; align-items: center; gap: 6px; min-height: var(--target-min); padding: 0 var(--space-3); border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
      .account-growth-show:hover { border-color: var(--accent); }
      .account-growth-show[hidden] { display: none; }
      .account-growth-pencil { width: 14px; height: 14px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      .account-growth-edit { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-2); border: 1px solid var(--accent); border-radius: 8px; background: var(--surface); }
      .account-growth-edit[hidden] { display: none; }
      .account-growth-input { width: 5.5rem; }
      .account-growth-unit { color: var(--text-muted); }
      .account-growth-hint { flex-basis: 100%; margin: 0; }
      .account-growth-error { flex-basis: 100%; }
      .account-growth-error:empty { display: none; }
      .account-growth-error .alert { margin: 0; }
      .account-history-line { display: flex; align-items: center; gap: var(--space-1); margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
      .account-history-line .txn-row-svg { width: 16px; height: 16px; flex: none; }
      .account-section { padding: 0; min-width: 0; }
      .account-section-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); }
      .account-section-head h3 { margin: 0; font-size: var(--text-base); }
      .account-section-count { font-weight: 400; color: var(--text-muted); }
      .account-section-head .btn, .account-section-link { margin-left: auto; }
      .account-section-link { color: var(--accent); }
      .account-empty { margin: 0; padding: 0 var(--space-4) var(--space-3); color: var(--text-muted); }
      .account-statement-list { list-style: none; margin: 0; padding: 0; }
      .account-statement { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); padding: var(--space-2) var(--space-4); border-top: 1px solid var(--border); }
      .account-statement-date { font-weight: 700; }
      .account-statement-notes { color: var(--text-muted); font-size: var(--text-sm); overflow-wrap: anywhere; min-width: 0; }
      .account-statement-balance { margin-left: auto; white-space: nowrap; }
      .account-latest-list { margin: 0; }
      .account-loan-body { display: grid; gap: var(--space-2); padding: 0 var(--space-4) var(--space-3); min-width: 0; }
      .account-payoff { margin: 0; }
      .account-payoff-chart { display: block; width: 100%; height: 110px; border-bottom: 1px solid var(--border); }
      .account-payoff-chart .is-now { fill: var(--accent); }
      .account-payoff-chart .is-plan { fill: var(--accent-tint); stroke: var(--accent-border); stroke-dasharray: 3 2; vector-effect: non-scaling-stroke; }
      .account-payoff-labels { display: flex; justify-content: space-between; gap: var(--space-2); margin: 0; font-size: var(--text-xs); color: var(--text-muted); }
      @media (max-width: 999.98px) {
        .account-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (max-width: 767.98px) {
        .account-answer { padding: var(--space-3); }
        .account-answer-actions .btn, .account-section-head .btn, .account-statement .btn, .account-growth .btn { min-height: 44px; }
        .account-answer .row-menu-item { min-height: 44px; }
        .account-section-head { padding: var(--space-3); }
        .account-loan-body { padding: 0 var(--space-3) var(--space-3); }
        .account-statement { padding: var(--space-2) var(--space-3); }
      }
    </style>
  `;
}

export function generateAccountPageView(data: AccountPageViewData): string {
  const { page } = data;
  const content = `
    ${getAccountPageStyles()}
    <div ${rootAttributes(page)}>
      ${renderAnswer(page, data.holdings)}
      ${renderCardSection(page.card)}
      ${renderLoan(page)}
      ${renderPaidFor(page.paidFor)}
      ${renderStatements(page)}
      ${renderLatest(page, data.rows)}
    </div>

    ${renderAccountDialogs({ banks: [], loanPaymentChoices: data.loanPaymentChoices, today: page.today, categories: data.categories ?? [], ownedAssetChoices: data.ownedAssetChoices })}
    ${renderStatementDialog(page)}
    ${page.card ? generateForecastForm(data.forecastForm) : ""}

    <script src="/focus-trap.js"></script>
    <script src="/accounts-controller.js"></script>
  `;
  return wrapWithNavigation(page.row.name, content, "accounts");
}
