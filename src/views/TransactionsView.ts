/** TransactionsView - the Transactions page: search, Filters and Show chips over every transaction on the compact shared row */

import {
  wrapWithNavigation,
  formatMoney,
  formatDate,
  escapeHtml,
} from "./BaseView";
import { generateCategoryOptions } from "./components";
import { generateForecastForm } from "./components/ForecastForm";
import type { Scenario } from "../models/Scenario";
import { CategoryWithPath } from "../models/Category";
import { formatMonthDisplay, isCalendarDate, relativeMonth } from "../utils/dateUtils";
import { UNCATEGORIZED_CATEGORY, UNCATEGORIZED_RULE_CATEGORY } from "../models/Category";
import { Account, AccountType } from "../models/Account";
import { getAccountTypeLabel } from "./AccountsView";
import { getRuleOfferStyles, renderRuleOfferSlot } from "./components/RuleOffer";
import {
  renderUncategorizedMerchantsLine,
} from "./components/MerchantList";
import { getFilterChipStyles } from "./components/FilterChips";
import { Transaction } from "../models/Transaction";
import { getLabelStyles } from "./components/Labels";
import { getBulkBarStyles, renderBulkControls } from "./components/BulkLabelBar";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { getRowMenuStyles } from "./components/RowMenu";
import {
  getTransactionsPageRowStyles,
  renderTransactionsPageRow,
  type TransactionsPageRow,
} from "./components/TransactionsPageRow";
import { generateMatchModal } from "./reconciliation/shared/ManualMatchControls";
import { SHOW_GROUPS, type ShowCounts, type ShowGroup } from "../models/TransactionStatus";
import type { RangeTotals } from "../services/transactionsRange";
import { getModalStyles as getMatchModalStyles } from "./reconciliation/styles/ReconciliationStyles";

interface TransactionViewData {
  transactions: Transaction[];
  total: number;
  statistics: {
    average: number;
    largest: number;
    smallest: number;
    oldestDate: string | null;
    newestDate: string | null;
    positiveSum: number;
    negativeSum: number;
    positiveCount: number;
    negativeCount: number;
  };
  page: number;
  pages: number;
}

interface TransactionFilters {
  dateFrom?: string;
  dateTo?: string;
  category?: string;
  categoryLeaf?: string[]; // For filtering by specific leaf categories (from drill-down)
  bucketAssumed?: string;
  unplanned?: string;
  unplannedMonth?: string;
  recurring?: string[];
  accountId?: number;
  ruleCategory?: string;
  account?: string;
  accountType?: string | string[];
  description?: string;
  amountMin?: number;
  amountMax?: number;
  label?: string;
}

const ACCOUNT_TYPE_FILTERS = Object.values(AccountType).map((value) => ({ value: value as string, label: getAccountTypeLabel(value) }));

// Past this many, a drill-down chip names the first few and counts the rest.
const CHIP_LEAVES_SHOWN = 3;

interface ActiveFilter {
  filter: string;
  label: string;
}

function selectedAccountTypes(filters: TransactionFilters): string[] {
  if (Array.isArray(filters.accountType)) return filters.accountType;
  if (filters.accountType) return [filters.accountType];
  return ACCOUNT_TYPE_FILTERS.map((type) => type.value);
}

function accountTypesFilterLabel(filters: TransactionFilters): string | undefined {
  const types = selectedAccountTypes(filters);
  const shown = ACCOUNT_TYPE_FILTERS.filter((type) => types.includes(type.value));
  if (shown.length === ACCOUNT_TYPE_FILTERS.length) return undefined;
  return `Account types ${shown.map((type) => type.label).join(", ") || "none"}`;
}

function isSet(value: string | number | undefined): boolean {
  return value !== undefined && value !== "" && !Number.isNaN(value);
}

function labelled(value: string | number | undefined, label: string): string | undefined {
  return isSet(value) ? label : undefined;
}

function dateLabel(value: string | undefined): string {
  if (!value) return "";
  return isCalendarDate(value) ? formatDate(value) : value;
}

function moneyLabel(value: number | undefined): string {
  return value === undefined ? "" : formatMoney(value);
}

// A drill-down narrows by its leaf categories; it reads as the parent when the link names one.
function categoryLabel(filters: TransactionFilters): string | undefined {
  if (filters.category === UNCATEGORIZED_CATEGORY) return "Uncategorized";
  return filters.category || leavesLabel(filters.categoryLeaf ?? []) || undefined;
}

function leavesLabel(leaves: string[]): string {
  const shown = leaves.slice(0, CHIP_LEAVES_SHOWN).join(", ");
  return leaves.length > CHIP_LEAVES_SHOWN ? `${shown} and ${leaves.length - CHIP_LEAVES_SHOWN} more` : shown;
}

/** The filters the list is narrowed by, in the order the panel shows them; the search box is its own trace */
function activeFilters(filters: TransactionFilters): ActiveFilter[] {
  const category = categoryLabel(filters);
  const rule = filters.ruleCategory === UNCATEGORIZED_RULE_CATEGORY ? "No category" : filters.ruleCategory;
  const labels: [string, string | undefined][] = [
    ["dateFrom", labelled(filters.dateFrom, `From ${dateLabel(filters.dateFrom)}`)],
    ["dateTo", labelled(filters.dateTo, `To ${dateLabel(filters.dateTo)}`)],
    ["account", labelled(filters.account, `Account ${filters.account}`)],
    ["accountTypes", accountTypesFilterLabel(filters)],
    ["category", labelled(category, `Category ${category}`)],
    ["ruleCategory", labelled(filters.ruleCategory, `Bucket ${rule}`)],
    ["bucketAssumed", labelled(filters.bucketAssumed, `Assumed bucket ${filters.bucketAssumed}`)],
    ["unplanned", labelled(filters.unplanned, "Unplanned")],
    ["recurring", filters.recurring?.length ? `Recurring, unplanned: ${leavesLabel(filters.recurring)}` : undefined],
    ["label", labelled(filters.label, `Label ${filters.label}`)],
    ["amountMin", labelled(filters.amountMin, `Min amount ${moneyLabel(filters.amountMin)}`)],
    ["amountMax", labelled(filters.amountMax, `Max amount ${moneyLabel(filters.amountMax)}`)],
  ];
  return labels.flatMap(([filter, label]) => (label ? [{ filter, label }] : []));
}

function renderFilterChip({ filter, label }: ActiveFilter): string {
  const name = escapeHtml(`Remove filter: ${label}`);
  return `<li><button type="button" class="filter-chip" data-action="remove-filter" data-filter="${filter}" aria-label="${name}">${escapeHtml(label)}<span class="filter-chip-remove" aria-hidden="true">×</span></button></li>`;
}

function renderFilterChips(filters: TransactionFilters): string {
  const active = activeFilters(filters);
  if (active.length === 0) return "";
  return `<div class="filter-chips" data-testid="transaction-filter-chips">
        <span class="filter-chips-label" id="filter-chips-label">Active filters</span>
        <ul class="filter-chip-list" aria-labelledby="filter-chips-label">${active.map(renderFilterChip).join("")}</ul>
        <button type="button" class="btn btn-secondary btn-sm" data-action="clear-filters">Clear all</button>
      </div>`;
}

function filterField(id: string, label: string, control: string): string {
  return `<div class="filter-field"><label for="${id}">${label}</label>${control}</div>`;
}

function inputFilter(id: string, type: string, value: string | number | undefined, extra = ""): string {
  const shown = isSet(value) ? String(value) : "";
  return `<input type="${type}" id="${id}" name="${id}" class="form-input" value="${escapeHtml(shown)}" data-action="apply-filters"${extra}>`;
}

// Drill-down params with no control of their own: data-hidden-filter is their chip, data-replaced-by the control that supersedes them.
function renderHiddenFilters(filters: TransactionFilters): string {
  const hidden = (name: string, value: string, chip: string, control: string) =>
    `<input type="hidden" name="${name}" value="${escapeHtml(value)}" data-hidden-filter="${chip}" data-replaced-by="${control}">`;
  const leaves = (filters.categoryLeaf ?? []).map((leaf) => hidden("categoryLeaf", leaf, "category", "category"));
  const bucket = filters.bucketAssumed ? [hidden("bucketAssumed", filters.bucketAssumed, "bucketAssumed", "ruleCategory")] : [];
  const accountId = filters.accountId ? [hidden("accountId", String(filters.accountId), "account", "account")] : [];
  const unplanned = filters.unplanned ? [hidden("unplanned", filters.unplanned, "unplanned", "")] : [];
  const unplannedMonth = filters.unplanned && filters.unplannedMonth ? [hidden("month", filters.unplannedMonth, "unplanned", "")] : [];
  const recurring = (filters.recurring ?? []).map((category) => hidden("recurring", category, "recurring", ""));
  return [...leaves, ...bucket, ...accountId, ...unplanned, ...unplannedMonth, ...recurring].join("");
}

function selectFilter(id: string, options: string, searchable = false): string {
  const search = searchable ? " data-searchable" : "";
  return `<select id="${id}" name="${id}" class="form-input" data-action="apply-filters"${search}>${options}</select>`;
}

function renderAccountTypeChecks(filters: TransactionFilters): string {
  const types = selectedAccountTypes(filters);
  const checks = ACCOUNT_TYPE_FILTERS.map(
    ({ value, label }) =>
      `<label class="filter-check"><input type="checkbox" name="accountType" value="${value}"${types.includes(value) ? " checked" : ""} data-action="apply-filters">${label}</label>`,
  ).join("");
  return `<div class="filter-field"><span class="filter-field-label" id="filter-account-types-label">Account types</span><div class="filter-checks" role="group" aria-labelledby="filter-account-types-label">${checks}</div></div>`;
}

function namedOptions(names: string[], selected: string | undefined): string {
  return names
    .map((name) => `<option value="${escapeHtml(name)}"${selected === name ? " selected" : ""}>${escapeHtml(name)}</option>`)
    .join("");
}

// Hidden until the household has a label; a label in the URL that no longer exists still shows as chosen.
function renderLabelFilter(filters: TransactionFilters, labelNames: string[]): string {
  const names = filters.label && !labelNames.includes(filters.label) ? [...labelNames, filters.label] : labelNames;
  if (names.length === 0) return "";
  const options = `<option value="">All labels</option>${namedOptions(names, filters.label)}`;
  return `<fieldset class="filter-set">
          <legend>Label</legend>
          ${filterField("label", "Label", selectFilter("label", options))}
        </fieldset>`;
}

/** The Filters panel: dates, account, category with type-to-filter, bucket, label and amount, closed until asked for */
function renderFilterPanel(
  filters: TransactionFilters,
  categories: CategoryWithPath[],
  accounts: Account[],
  ruleCategories: { id: number; name: string; color_code?: string }[],
  labelNames: string[],
): string {
  // categoryLeaf only filters on the server; the picker shows the drilled-down category.
  const categoryOptions = generateCategoryOptions({
    categories,
    selectedCategory: filters.category || "",
    includeAll: true,
    uncategorized: {
      value: UNCATEGORIZED_CATEGORY,
      label: "Uncategorized",
    },
  });
  const accountOptions = `<option value="">All accounts</option>${namedOptions(accounts.map((acc) => acc.name), filters.account)}`;
  // Same rows as the category dropdown's Uncategorized choice (#893)
  const noRule = `<option value="${UNCATEGORIZED_RULE_CATEGORY}"${filters.ruleCategory === UNCATEGORIZED_RULE_CATEGORY ? " selected" : ""}>No category</option>`;
  const ruleOptions = `<option value="">All buckets</option>${namedOptions(ruleCategories.map((rule) => rule.name), filters.ruleCategory)}${noRule}`;

  return `<div id="txn-filter-panel" class="txn-filter-panel" data-testid="txn-filter-panel" hidden>
      <fieldset class="filter-set">
        <legend>Period</legend>
        <div class="filter-pair">
          ${filterField("dateFrom", "From", inputFilter("dateFrom", "date", filters.dateFrom))}
          ${filterField("dateTo", "To", inputFilter("dateTo", "date", filters.dateTo))}
        </div>
      </fieldset>
      <fieldset class="filter-set">
        <legend>Account</legend>
        ${filterField("account", "Account", selectFilter("account", accountOptions))}
        ${renderAccountTypeChecks(filters)}
      </fieldset>
      <fieldset class="filter-set">
        <legend>Category</legend>
        ${filterField("category", "Category", selectFilter("category", categoryOptions, true))}
        ${filterField("ruleCategory", "Bucket", selectFilter("ruleCategory", ruleOptions))}
      </fieldset>
      ${renderLabelFilter(filters, labelNames)}
      <fieldset class="filter-set">
        <legend>Amount</legend>
        <div class="filter-pair">
          ${filterField("amountMin", "Min amount", inputFilter("amountMin", "number", filters.amountMin, ' step="0.01"'))}
          ${filterField("amountMax", "Max amount", inputFilter("amountMax", "number", filters.amountMax, ' step="0.01"'))}
        </div>
      </fieldset>
    </div>`;
}

interface BarState {
  show?: ShowGroup;
  page: number;
  limit?: number;
  sortBy: string;
  sortOrder: string;
}

// Values the form sends that no visible control holds: the Show chip, the page and an asked-for page size.
function renderBarState(state: BarState): string {
  const page = state.page > 1 ? String(state.page) : "";
  const limit = state.limit === undefined ? "" : `<input type="hidden" name="limit" value="${state.limit}">`;
  return `<input type="hidden" name="show" value="${state.show ?? ""}"><input type="hidden" name="page" value="${page}">${limit}`;
}

/** The form behind the bar: htmx sends it on any change and swaps in the results, the address following (#2429) */
function renderFilterForm(filters: TransactionFilters, panel: string, state: BarState): string {
  return `<form id="txn-filter-form" class="txn-filter-form" role="search" aria-label="Transactions"
      hx-get="/api/transactions" hx-target="#txn-results" hx-select="#txn-results" hx-swap="outerHTML" hx-push-url="true"
      hx-trigger="submit, txn-apply" hx-sync="this:replace">
      <div class="txn-bar">
        <input type="search" id="txn-search" name="description" class="form-input txn-search" value="${escapeHtml(filters.description ?? "")}" placeholder="Search descriptions, categories or amounts" aria-label="Search transactions" autocomplete="off" data-action="search">
        <button type="button" class="btn btn-secondary" data-action="toggle-filters" aria-expanded="false" aria-controls="txn-filter-panel">Filters</button>
        ${renderSortSelect(state.sortBy, state.sortOrder)}
      </div>
      ${panel}
      ${renderHiddenFilters(filters)}
      ${renderBarState(state)}
    </form>`;
}

const SHOW_LABELS: Record<ShowGroup, string> = {
  "needs-review": "Needs review",
  "not-in-plan": "Not in the plan",
  matched: "Matched",
  budget: "In a budget",
  transfer: "Transfers",
};

function showChip(value: ShowGroup | "", label: string, count: number, pressed: boolean): string {
  return `<button type="button" class="btn btn-secondary btn-sm segment" data-action="txn-show" data-show="${value}" aria-pressed="${pressed}">${label} <span class="segment-count">${count}</span></button>`;
}

/** Show chips by what happened, each with its count over the whole range; All when none is picked */
function renderShowChips(counts: ShowCounts, show: ShowGroup | undefined): string {
  const chips = [showChip("", "All", counts.all, !show), ...SHOW_GROUPS.map((group) => showChip(group, SHOW_LABELS[group], counts[group], show === group))];
  return `<div class="segmented txn-show" role="group" aria-label="Show" data-testid="txn-show">${chips.join("")}</div>`;
}

function signedMoney(amount: number): string {
  return amount > 0 ? `+${formatMoney(amount)}` : formatMoney(amount);
}

/** One line: how many, which days, money in and money out by Month's definition (#2430) */
function renderRangeLine(totals: RangeTotals, filters: TransactionFilters): string {
  const noun = totals.count === 1 ? "transaction" : "transactions";
  const from = filters.dateFrom || totals.from;
  const to = filters.dateTo || totals.to;
  const days = from && to ? `, ${escapeHtml(dateLabel(from))} to ${escapeHtml(dateLabel(to))}` : "";
  return `<p class="txn-range" data-testid="txn-range">${totals.count} ${noun}${days} · money in <b>${signedMoney(totals.moneyIn)}</b> · money out <b>${signedMoney(totals.moneyOut)}</b> · transfers left out</p>`;
}

const SORT_OPTIONS = [
  { value: "date:DESC", label: "Newest first" },
  { value: "date:ASC", label: "Oldest first" },
  { value: "amount:ASC", label: "Biggest spending first" },
  { value: "amount:DESC", label: "Biggest income first" },
  { value: "description:ASC", label: "Description, A to Z" },
];

function renderSortSelect(sortBy: string, sortOrder: string): string {
  const current = `${sortBy}:${sortOrder}`;
  const options = SORT_OPTIONS.map(
    (o) => `<option value="${o.value}"${o.value === current ? " selected" : ""}>${o.label}</option>`,
  ).join("");
  return `<select name="sort" class="form-input txn-sort" aria-label="Sort" data-action="apply-filters" data-testid="txn-sort">${options}</select>`;
}

function monthHeading(month: string, thisMonth: string): string {
  const { label } = relativeMonth(month, thisMonth);
  const near = label === "This month" || label === "Last month";
  const lead = near ? `<span class="txn-month-relative">${label} · </span>` : "";
  return `<h3 class="txn-month-heading" data-testid="txn-month-heading">${lead}${formatMonthDisplay(month, "long")}</h3>`;
}

// Month headings only read true while the list runs by date.
function groupByMonth(rows: TransactionsPageRow[]): Map<string, TransactionsPageRow[]> {
  const months = new Map<string, TransactionsPageRow[]>();
  for (const row of rows) {
    const month = row.transaction.date.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), row]);
  }
  return months;
}

function rowList(rows: TransactionsPageRow[]): string {
  return `<ul class="txn-row-list" data-controller="transaction-row">${rows.map(renderTransactionsPageRow).join("")}</ul>`;
}

function renderRows(rows: TransactionsPageRow[], sortBy: string, thisMonth: string): string {
  if (rows.length === 0) return `<p class="no-results">No transactions found</p>`;
  if (sortBy !== "date") return rowList(rows);
  return [...groupByMonth(rows)]
    .map(([month, monthRows]) => `<section class="txn-month">${monthHeading(month, thisMonth)}${rowList(monthRows)}</section>`)
    .join("");
}

interface TransactionsList {
  result: TransactionViewData;
  rows: TransactionsPageRow[];
  page: number;
  sortBy: string;
  thisMonth: string;
}

/** The list card: the rows on the compact shared row, then pages */
function generateTransactionsCard(list: TransactionsList): string {
  // The rule controller re-fetches this card after a rule changes rows.
  return `<div id="transactions-data" class="card txn-list-card" data-controller="transaction-rows">
      ${renderRows(list.rows, list.sortBy, list.thisMonth)}
      ${generatePaginationControls(list.result, list.page)}
    </div>`;
}

function pageButton(target: number, label: string, active = false): string {
  const current = active ? ` aria-current="page"` : "";
  return `<button type="button" class="page-btn${active ? " active" : ""}" data-action="txn-page" data-page="${target}"${current}>${label}</button>`;
}

/** Generates pagination controls */
function generatePaginationControls(result: TransactionViewData, page: number): string {
  const maxVisiblePages = 10;
  const startPage = Math.max(1, page - Math.floor(maxVisiblePages / 2));
  const endPage = Math.min(result.pages, startPage + maxVisiblePages - 1);
  const buttons: string[] = [];
  if (page > 1) buttons.push(pageButton(page - 1, "Previous"));
  for (let i = startPage; i <= endPage; i++) buttons.push(pageButton(i, String(i), i === page));
  if (page < result.pages) buttons.push(pageButton(page + 1, "Next"));
  return `<nav class="pagination-container" aria-label="Pages"><div class="pagination">${buttons.join("")}</div></nav>`;
}

/** The Show chips and range line, when the route counted the range */
function renderRangeSummary(range: TransactionsRangeView | undefined, filters: TransactionFilters, show: ShowGroup | undefined): string {
  if (!range) return "";
  return `${renderShowChips(range.counts, show)}${renderRangeLine(range.totals, filters)}`;
}

interface TransactionsRangeView {
  counts: ShowCounts;
  totals: RangeTotals;
}

interface TransactionsViewOptions {
  /** The page's rows on the compact shared row (#2428) */
  rows?: TransactionsPageRow[];
  /** The Show chip counts and range line over every filtered row (#2429) */
  range?: TransactionsRangeView;
  show?: ShowGroup;
  /** A page size the address asked for, kept across filter changes */
  limit?: number;
  /** The household's month, for the This month and Last month headings */
  thisMonth?: string;
  /** This page's own URL, which row actions reload in place */
  reloadUrl?: string;
  categories?: CategoryWithPath[];
  scenarios?: Scenario[];
  accounts?: Account[];
  ruleCategories?: { id: number; name: string; color_code?: string }[];
  /** All-time count the Uncategorized filter lists; the line hides at 0 (#769). */
  uncategorizedCount?: number;
  /** Every label the household has, for the Label filter. */
  labelNames?: string[];
}

/** Main function to generate the complete transactions view HTML */
export function generateTransactionsView(
  result: TransactionViewData,
  filters: TransactionFilters,
  page: number,
  sortBy: string,
  sortOrder: string,
  opts: TransactionsViewOptions = {},
): string {
  const panel = renderFilterPanel(filters, opts.categories ?? [], opts.accounts ?? [], opts.ruleCategories ?? [], opts.labelNames ?? []);
  const list = generateTransactionsCard({ result, rows: opts.rows ?? [], page, sortBy, thisMonth: opts.thisMonth ?? "" });

  const transactionsContent = `
    ${getRuleOfferStyles()}
    ${generateTransactionsSpecificStyles()}

    <section class="page-section txn-page" data-reload-url="${escapeHtml(opts.reloadUrl ?? "/api/transactions")}" data-no-scroll-to-top
      data-controller="transaction-filters" data-testid="transaction-filters">
      ${renderRuleOfferSlot()}

      ${renderFilterForm(filters, panel, { show: opts.show, page, limit: opts.limit, sortBy, sortOrder })}
      <div id="txn-results" class="txn-results">
        ${renderUncategorizedMerchantsLine(opts.uncategorizedCount ?? 0)}
        ${renderRangeSummary(opts.range, filters, opts.show)}
        ${renderFilterChips(filters)}
        ${renderBulkControls({ kind: "transaction", pageCount: opts.rows?.length ?? 0, total: result.total, categories: opts.categories, ruleCategories: opts.ruleCategories })}
        ${list}
      </div>
      ${generateForecastForm({ categories: opts.categories, scenarios: opts.scenarios })}
      ${generateMatchModal()}
      ${generateDeleteConfirmationModal()}
    </section>

    <script src="/transactions.js"></script>
    <script src="/transactions-filters-controller.js"></script>
    <script src="/category-view-controller.js"></script>
    <script src="/category-rules-controller.js"></script>
    <script src="/transactions-rows-controller.js"></script>
    <script src="/bulk-label-controller.js"></script>
    <script src="/transaction-row-controller.js"></script>
  `;

  return wrapWithNavigation(
    "Transactions",
    transactionsContent,
    "transactions",
  );
}

/** Generates view-specific styles for the transactions view */
function generateTransactionsSpecificStyles(): string {
  return `
    <style>
      .txn-filter-form { margin-bottom: var(--space-3); }

      .txn-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
      }

      .txn-bar .form-input,
      .txn-bar .btn {
        box-sizing: border-box;
        min-height: var(--target-min);
        margin: 0;
      }

      .txn-bar .txn-search { flex: 1 1 18rem; min-width: 0; width: auto; }

      .txn-bar .txn-sort { flex: 0 0 auto; width: auto; }

      .txn-filter-panel {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
        gap: var(--space-4);
        margin-top: var(--space-2);
        padding: var(--space-4);
        background: var(--surface);
        border: 1px solid transparent;
        border-radius: var(--card-radius);
        box-shadow: var(--card-shadow);
      }

      .txn-filter-panel[hidden] { display: none; }

      .filter-set {
        min-width: 0;
        margin: 0;
        padding: 0;
        border: 0;
      }

      .filter-set legend {
        margin-bottom: var(--space-2);
        padding: 0;
        font-size: var(--text-sm);
        font-weight: 600;
        color: var(--text);
      }

      .filter-field {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        margin-bottom: var(--space-2);
        min-width: 0;
      }

      .filter-field label,
      .filter-field-label {
        font-size: var(--text-xs);
        color: var(--text-muted);
      }

      .filter-field .form-input {
        box-sizing: border-box;
        height: 2.25rem;
        font-size: var(--text-sm);
      }

      .filter-pair {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--space-2);
      }

      .filter-checks {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-3);
      }

      .filter-field .filter-check {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        font-size: var(--text-sm);
        color: var(--text);
        cursor: pointer;
      }

      ${getFilterChipStyles()}

      .txn-results .filter-chips {
        margin: 0 0 var(--space-2);
        padding-top: 0;
        border-top: 0;
      }

      .segmented.txn-show { gap: var(--space-1); margin-bottom: var(--space-2); }

      .segmented.txn-show .segment { border-radius: 999px; }

      .txn-show .segment-count { font-weight: 400; color: inherit; }

      .txn-range {
        margin: 0 0 var(--space-3);
        font-size: var(--text-sm);
        color: var(--text-muted);
      }

      .txn-range b { color: var(--text); }

      .txn-list-card { padding: var(--space-2) 0; }

      ${getLabelStyles()}
      ${getBulkBarStyles()}
      ${getTransactionRowStyles()}
      ${getRowMenuStyles()}
      ${getTransactionsPageRowStyles()}
      ${getMatchModalStyles()}

      .txn-month + .txn-month { margin-top: var(--space-4); }

      .txn-month-heading {
        margin: 0 0 var(--space-1);
        padding: 0 var(--space-3);
        font-size: var(--text-sm);
        font-weight: 600;
        color: var(--text-muted);
      }

      .txn-month-relative { color: var(--text); }

      .pagination-container {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: var(--space-2);
        margin: var(--space-4) 0 var(--space-2);
        flex-wrap: wrap;
      }

      .pagination {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1);
      }

      .page-btn {
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-strong);
        background: var(--surface);
        color: var(--text);
        border-radius: 4px;
        cursor: pointer;
        font-size: var(--text-sm);
      }

      .page-btn:hover:not(:disabled):not(.active) {
        background: var(--surface-sunken);
        border-color: var(--text-muted);
      }

      .page-btn.active {
        background: var(--accent);
        color: var(--text-on-color);
        border-color: var(--accent);
      }

      .no-results {
        text-align: center;
        color: var(--text-muted);
        padding: var(--space-6);
      }

      @media (max-width: 768px) {
        .filter-chip,
        .filter-chips .btn,
        .txn-show .segment,
        .page-btn {
          min-height: 44px;
        }
      }
    </style>
  `;
}

/** Generates the delete confirmation modal */
function generateDeleteConfirmationModal(): string {
  return `
    <div id="delete-modal" class="modal">
      <div class="modal-content-wrapper">
        <div class="modal-header">
          <h2>⚠️ Confirm Delete</h2>
          <button class="modal-close" data-action="delete-close">×</button>
        </div>
        <div class="modal-body" style="padding: 24px;">
          <p style="margin-bottom: 16px;">Are you sure you want to delete this transaction?</p>
          <div style="background: var(--page-bg); padding: 12px; border-radius: 4px; margin-bottom: 20px;">
            <div style="font-size: 14px; margin-bottom: 4px;">
              <strong>Description:</strong> <span id="delete-transaction-description"></span>
            </div>
            <div style="font-size: 14px;">
              <strong>Date:</strong> <span id="delete-transaction-date"></span>
            </div>
          </div>
          <p style="color: var(--danger); font-weight: 500; margin-bottom: 20px;">
            This action cannot be undone.
          </p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" data-action="delete-close">
              Cancel
            </button>
            <button type="button" class="btn btn-danger" data-action="delete-confirm">
              Delete Transaction
            </button>
          </div>
          <div id="delete-error" class="error-message" style="display: none;"></div>
        </div>
      </div>
    </div>
    
    <style>
      .btn-danger {
        background: var(--danger);
        color: white;
      }
      
      .btn-danger:hover {
        background: var(--danger);
      }
      
    </style>

    <!-- Note: All delete modal functions are defined in /transactions.js -->
  `;
}

