// Plan items, decisions first (#2462): the period month, the answer card, one bar, Show chips and the plan on the shared compact row.

import type { CategoryWithPath } from "../models/Category";
import { planItemLabel } from "../models/Forecast";
import {
  FREQUENCY_OPTIONS,
  PLAN_GROUPINGS,
  PLAN_SHOWS,
  type PlanAnswer,
  type PlanGroup,
  type PlanGrouping,
  type PlanItemsFilters,
  type PlanItemsPageData,
  type PlanShow,
} from "../models/PlanItems";
import { addMonths, formatMonthDisplay, monthWords } from "../utils/dateUtils";
import { escapeHtml, formatMoney, jsonAttr, wrapWithNavigation } from "./BaseView";
import { generateCategoryOptions } from "./components/CategoryDropdown";
import { renderEmptyState } from "./components/EmptyState";
import { getFilterChipStyles } from "./components/FilterChips";
import { generateForecastForm } from "./components/ForecastForm";
import { getMonthPickerStyles, monthPickerChipAttributes, renderMonthPickerDialog } from "./components/MonthPicker";
import { getPeriodRowStyles, renderPeriodRow } from "./components/PeriodRow";
import { getBulkBarStyles, renderBulkControls } from "./components/BulkLabelBar";
import { PLAN_RESULTS_ID, getPlanRowStyles, renderHistoryRow, renderPlanLineRow, type PlanRowOptions } from "./components/PlanRow";
import { createModal } from "./components/Modal";
import { getRatioBarStyles, renderMeasuredRatio } from "./components/RatioBar";
import { getRowMenuStyles, renderRowMenu } from "./components/RowMenu";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { getCompactRowStyles } from "./components/TransactionsPageRow";
import { generateMatchModal } from "./reconciliation/shared/ManualMatchControls";
import { getModalStyles as getMatchModalStyles } from "./reconciliation/styles/ReconciliationStyles";
import { getModalStyles } from "./SharedStyles";

export const FORECASTS_PATH = "/api/forecasts";
export const PLAN_HISTORY_URL = `${FORECASTS_PATH}?show=history`;

export type ForecastAssign = NonNullable<PlanItemsPageData["assign"]>;

export function planItemsMonthUrl(month: string): string {
  return `${FORECASTS_PATH}?month=${month}`;
}

type UrlState = Pick<PlanItemsPageData, "month" | "filters" | "includeWhatIf" | "show" | "backTo">;

const FILTER_KEYS: (keyof PlanItemsFilters)[] = ["q", "accountType", "frequency", "category"];

// Month first, then what narrows the list; Group is kept per user, not in links.
function pageUrl(state: UrlState): string {
  const params = new URLSearchParams({ month: state.month });
  FILTER_KEYS.forEach((key) => {
    if (state.filters[key]) params.set(key, state.filters[key]!);
  });
  if (state.includeWhatIf) params.set("whatif", "1");
  if (state.show) params.set("show", state.show);
  if (state.backTo) params.set("back", state.backTo);
  return `${FORECASTS_PATH}?${params.toString()}`;
}

const ACCOUNT_TYPES: [string, string][] = [
  ["cash", "Cash"],
  ["credit", "Credit"],
  ["investment", "Investment"],
];

const GROUPING_LABELS: Record<PlanGrouping, string> = { state: "State", bucket: "Bucket", frequency: "Frequency" };

const SHOW_LABELS: Record<PlanShow, string> = {
  "off-plan": "Off plan",
  suggested: "Match suggested",
  "not-seen": "Not seen yet",
  matched: "Matched",
  "not-due": "Not due",
  history: "From your history",
};

const optionLabel = (options: [string, string][], value: string) => options.find(([key]) => key === value)?.[1] ?? value;

function filterLabel(key: keyof PlanItemsFilters, value: string): string {
  switch (key) {
    case "q":
      return `Search “${value}”`;
    case "accountType":
      return `Account ${optionLabel(ACCOUNT_TYPES, value).toLowerCase()}`;
    case "frequency":
      return `Frequency ${optionLabel(FREQUENCY_OPTIONS, value).toLowerCase()}`;
    case "category":
      return `Category ${value}`;
  }
}

const activeFilterKeys = (filters: PlanItemsFilters) => FILTER_KEYS.filter((key) => filters[key]);

const dollars = (amount: number) => formatMoney(amount, { whole: true });

function renderPeriod(data: PlanItemsPageData): string {
  const step = (offset: number, name: string) => ({ url: pageUrl({ ...data, month: addMonths(data.month, offset) }), name });
  return renderPeriodRow({
    idPrefix: "plan-period",
    label: formatMonthDisplay(data.month, "long"),
    relative: monthWords(data.month, data.today),
    steps: { previous: step(-1, "Previous month"), next: step(1, "Next month") },
    picker: monthPickerChipAttributes(new URLSearchParams({ month: data.month, lens: "plan" })),
    dialog: renderMonthPickerDialog(),
    attributes: 'id="plan-period-row" data-testid="period-row" data-controller="month-header"',
  });
}

function decisionsWords(answer: PlanAnswer, month: string): string {
  const count = answer.offPlan + answer.suggested;
  if (count === 0) return `Nothing needs a decision in ${formatMonthDisplay(month, "name")}`;
  return count === 1 ? "1 plan line needs a decision" : `${count} plan lines need a decision`;
}

function renderSplit(answer: PlanAnswer): string {
  const split = answer.split;
  if (!split || split.moneyIn <= 0) return "";
  const ratios = split.buckets.map((b) => ({ categoryName: b.bucket, targetPercentage: b.line, actualPercentage: b.share ?? 0, colorCode: b.colorCode }));
  const rest =
    split.noPlanShare === null
      ? ""
      : `<p class="plan-answer-rest" data-testid="plan-answer-no-line">No plan line ${Math.round(split.noPlanShare)}% · ${dollars(split.noPlanLine)} a month</p>`;
  return `<div class="plan-answer-split" data-testid="plan-answer-split"><p class="plan-answer-label">The plan's split in an average month</p>${renderMeasuredRatio(ratios, { unassigned: 0 })}${rest}</div>`;
}

function renderFacts(answer: PlanAnswer, month: string): string {
  return `<ul class="plan-answer-facts" aria-label="${escapeHtml(`The plan in ${formatMonthDisplay(month, "name")}`)}">
      <li data-testid="plan-fact-in">Money in <b>${dollars(answer.moneyIn)}</b></li>
      <li data-testid="plan-fact-out">Planned out <b>${dollars(answer.plannedOut)}</b></li>
      <li data-testid="plan-fact-left"><b>${dollars(answer.leftOver)}</b> no plan line</li>
      <li data-testid="plan-fact-yearly">Yearly bills <b>${dollars(answer.yearlyBills)} a year</b></li>
    </ul>`;
}

function renderAnswer(data: PlanItemsPageData): string {
  const decide = data.answer.offPlan + data.answer.suggested > 0;
  return `<section id="plan-answer" class="card plan-answer" data-testid="plan-answer" aria-label="The plan at a glance">
      <p class="plan-answer-head${decide ? " is-attention" : ""}" data-testid="plan-answer-decisions">${escapeHtml(decisionsWords(data.answer, data.month))}</p>
      ${renderFacts(data.answer, data.month)}
      ${renderSplit(data.answer)}
    </section>`;
}

function menuLink(url: string, label: string, testId: string): string {
  return `<a class="row-menu-item" role="menuitem" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="${testId}">${label}</a>`;
}

function renderMore(month: string): string {
  const download = `<a class="row-menu-item" role="menuitem" href="/api/export/workbook?year=${month.slice(0, 4)}" download data-testid="plan-download">Download</a>`;
  return renderRowMenu(
    [menuLink("/api/forecasts/import", "Import from a spreadsheet", "plan-import-link"), menuLink("/api/forecasts/goals", "Savings goals", "savings-goals-link"), download],
    { html: "⋯", label: "More for Plan items", className: "btn btn-secondary plan-more" },
  );
}

// The controller enables the hidden group only on a pick, so every other request leaves the saved Group alone.
function renderGroupBy(grouping: PlanGrouping): string {
  const buttons = PLAN_GROUPINGS.map(
    (g) =>
      `<button type="button" class="btn btn-secondary btn-sm segment" data-action="plan-group" data-group="${g}" aria-pressed="${g === grouping}">${GROUPING_LABELS[g]}</button>`,
  ).join("");
  return `<input type="hidden" name="group" value="${grouping}" disabled><div class="segmented plan-group-by" role="group" aria-label="Group" data-testid="plan-group-by">${buttons}</div>`;
}

function selectOptions(options: [string, string][], selected: string | undefined, all: string): string {
  const items = options.map(([value, text]) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(text)}</option>`);
  return `<option value="">${all}</option>${items.join("")}`;
}

function field(id: string, label: string, control: string): string {
  return `<div class="filter-field"><label for="${id}">${label}</label>${control}</div>`;
}

function renderFilterPanel(data: PlanItemsPageData, categories: CategoryWithPath[]): string {
  const { filters } = data;
  const category = generateCategoryOptions({ categories, selectedCategory: filters.category || "", includeAll: true });
  return `<div id="plan-filter-panel" class="plan-filter-panel" data-testid="plan-filter-panel" hidden>
      ${field("plan-account-type", "Account", `<select id="plan-account-type" name="accountType" class="form-input">${selectOptions(ACCOUNT_TYPES, filters.accountType, "All accounts")}</select>`)}
      ${field("plan-frequency", "Frequency", `<select id="plan-frequency" name="frequency" class="form-input">${selectOptions(FREQUENCY_OPTIONS, filters.frequency, "Any frequency")}</select>`)}
      ${field("plan-category", "Category", `<select id="plan-category" name="category" class="form-input" data-searchable>${category}</select>`)}
      <label class="plan-whatif"><input type="checkbox" name="whatif" value="1"${data.includeWhatIf ? " checked" : ""}> Include what-if</label>
    </div>`;
}

function renderBar(data: PlanItemsPageData): string {
  return `<form id="plan-filter-form" class="plan-filter-form" role="search" aria-label="Plan items"
      hx-get="${FORECASTS_PATH}" hx-target="#${PLAN_RESULTS_ID}" hx-select="#${PLAN_RESULTS_ID}" hx-select-oob="#plan-period-row" hx-swap="outerHTML" hx-push-url="true"
      hx-trigger="submit, change, plan-apply" hx-sync="this:replace" hx-disinherit="*">
      <input type="hidden" name="month" value="${data.month}">
      <input type="hidden" name="show" value="${data.show ?? ""}">
      <div class="plan-bar" data-testid="plan-bar">
        <input type="search" id="plan-search" name="q" class="form-input plan-search" value="${escapeHtml(data.filters.q ?? "")}" placeholder="Search plan items" aria-label="Search plan items" autocomplete="off" data-action="search">
        <button type="button" class="btn btn-secondary" data-action="toggle-filters" aria-expanded="false" aria-controls="plan-filter-panel">Filters</button>
        ${renderGroupBy(data.grouping)}
        <button type="button" class="btn btn-primary" data-action="add-forecast" data-testid="plan-add">+ Add plan item</button>
        ${renderMore(data.month)}
      </div>
      ${renderFilterPanel(data, data.categories)}
    </form>`;
}

function renderFilterChips(filters: PlanItemsFilters): string {
  const active = activeFilterKeys(filters);
  if (active.length === 0) return "";
  const chips = active.map((key) => {
    const label = filterLabel(key, filters[key]!);
    return `<li><button type="button" class="filter-chip" data-action="remove-filter" data-filter="${key}" aria-label="${escapeHtml(`Remove filter: ${label}`)}">${escapeHtml(label)}<span class="filter-chip-remove" aria-hidden="true">×</span></button></li>`;
  });
  return `<div class="filter-chips" data-testid="plan-filter-chips">
      <span class="filter-chips-label" id="plan-chips-label">Active filters</span>
      <ul class="filter-chip-list" aria-labelledby="plan-chips-label">${chips.join("")}</ul>
      <button type="button" class="btn btn-secondary btn-sm" data-action="clear-filters">Clear all</button>
    </div>`;
}

function showChip(value: PlanShow | "", label: string, count: number, pressed: boolean): string {
  return `<button type="button" class="btn btn-secondary btn-sm segment" data-action="plan-show" data-show="${value}" aria-pressed="${pressed}">${label} <span class="segment-count">${count}</span></button>`;
}

function renderShowChips(data: PlanItemsPageData): string {
  const all = data.lines.length + data.history.length;
  const chips = [showChip("", "All", all, !data.show), ...PLAN_SHOWS.map((show) => showChip(show, SHOW_LABELS[show], data.counts[show], data.show === show))];
  return `<div class="segmented plan-show" role="group" aria-label="Show" data-testid="plan-show">${chips.join("")}</div>`;
}

function stateTitle(key: string, month: string): string {
  const name = formatMonthDisplay(month, "name");
  const titles: Record<string, string> = {
    decide: "Needs a decision first",
    matched: `Matched in ${name}`,
    "not-seen": `Not seen yet in ${name}`,
    "not-due": `Not due in ${name}`,
    "what-if": "What-if lines",
  };
  return titles[key] ?? key;
}

function groupTitle(group: PlanGroup, data: PlanItemsPageData): string {
  if (data.grouping === "state") return stateTitle(group.key, data.month);
  if (data.grouping === "frequency") return optionLabel(FREQUENCY_OPTIONS, group.key);
  return group.key || "No bucket";
}

// What needs nothing folds to one line under State; a picked Show chip or another grouping opens everything.
const FOLDED = new Set(["matched", "not-seen", "not-due", "what-if"]);

function isOpen(key: string, data: PlanItemsPageData): boolean {
  return Boolean(data.show) || data.grouping !== "state" || !FOLDED.has(key);
}

function groupAside(group: PlanGroup, data: PlanItemsPageData): string {
  if (data.grouping !== "state") return ` · ${dollars(Math.abs(group.monthly))} a month`;
  if (!FOLDED.has(group.key)) return "";
  return ` · ${group.lines.map((line) => planItemLabel(line.item)).join(" · ")}`;
}

function renderDetails(key: string, title: string, count: number, aside: string, open: boolean, rows: string): string {
  return `<details class="plan-group" data-testid="plan-group" data-group-key="${escapeHtml(key)}"${open ? " open" : ""}>
      <summary class="plan-group-summary"><span class="plan-group-title">${escapeHtml(title)}</span> <span class="plan-group-count">${count}</span><span class="plan-group-aside">${escapeHtml(aside)}</span></summary>
      <ul class="txn-row-list plan-row-list">${rows}</ul>
    </details>`;
}

function renderGroup(group: PlanGroup, data: PlanItemsPageData, options: PlanRowOptions): string {
  const rows = group.lines.map((line) => renderPlanLineRow(line, options)).join("");
  return renderDetails(group.key, groupTitle(group, data), group.lines.length, groupAside(group, data), isOpen(group.key, data), rows);
}

function renderHistory(data: PlanItemsPageData, options: PlanRowOptions): string {
  if (data.history.length === 0 || (data.show && data.show !== "history")) return "";
  const rows = data.history.map((proposal) => renderHistoryRow(proposal, options)).join("");
  return renderDetails("history", "From your history", data.history.length, "", true, rows);
}

// No plan line and nothing in the history to offer: the bar's + Add plan item leads, the import beside it.
function hasNoPlan(data: PlanItemsPageData): boolean {
  return data.planCount === 0 && data.history.length === 0 && activeFilterKeys(data.filters).length === 0 && !data.includeWhatIf;
}

function renderNothing(data: PlanItemsPageData): string {
  const active = activeFilterKeys(data.filters).map((key) => filterLabel(key, data.filters[key]!));
  if (hasNoPlan(data)) {
    return renderEmptyState({
      message: "No plan items yet. Add the bills and income you expect to plan around.",
      actionLabel: "Import from a spreadsheet",
      actionUrl: "/api/forecasts/import",
      quiet: true,
    });
  }
  const shown = data.show ? SHOW_LABELS[data.show].toLowerCase() : "listed";
  const words = active.length > 0 ? `No plan items match ${active.join(", ")}.` : `Nothing is ${shown} in ${formatMonthDisplay(data.month)}.`;
  const clear = active.length > 0 ? `<button type="button" class="btn btn-secondary" data-action="clear-filters">Clear filters</button>` : "";
  return `<div class="plan-empty" data-testid="plan-empty" role="status"><p>${escapeHtml(words)}</p>${clear}</div>`;
}

function outcomeAttributes(data: PlanItemsPageData): string {
  const added = data.outcome?.added?.length ? ` data-undo-added="${jsonAttr(data.outcome.added)}"` : "";
  const dismissed = data.outcome?.dismissed
    ? ` data-undo-dismissed-key="${escapeHtml(data.outcome.dismissed.key)}" data-undo-dismissed-label="${escapeHtml(data.outcome.dismissed.label)}"`
    : "";
  return added + dismissed;
}

function renderResults(data: PlanItemsPageData): string {
  const options: PlanRowOptions = { month: data.month, thisMonth: data.today.slice(0, 7), returnUrl: pageUrl(data) };
  const groups = data.groups.map((group) => renderGroup(group, data, options)).join("") + renderHistory(data, options);
  const lineCount = data.groups.reduce((sum, group) => sum + group.lines.length, 0);
  return `<div id="${PLAN_RESULTS_ID}" class="plan-results" data-testid="plan-results"${outcomeAttributes(data)}>
      ${renderFilterChips(data.filters)}
      ${hasNoPlan(data) ? "" : renderShowChips(data)}
      ${renderBulkControls({ kind: "forecast", pageCount: lineCount, total: lineCount })}
      ${groups || renderNothing(data)}
    </div>`;
}

function assignAttributes(assign?: ForecastAssign): string {
  if (!assign) return "";
  const category = assign.category ? ` data-assign-category="${escapeHtml(assign.category)}"` : "";
  return ` data-month="${escapeHtml(assign.month)}" data-assign-amount="${assign.amount}"${category}`;
}

function getPlanItemsStyles(): string {
  return `
    .plan-page { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) 0; min-width: 0; }
    .plan-back-link { align-self: flex-start; display: inline-flex; align-items: center; min-height: var(--target-min); font-size: var(--text-sm); font-weight: 600; color: var(--accent); text-decoration: none; }
    .plan-back-link:hover { text-decoration: underline; }
    .plan-answer { display: grid; gap: var(--space-2); padding: var(--space-3) var(--space-4); }
    .plan-answer-head { margin: 0; font-size: var(--text-lg); font-weight: 700; }
    .plan-answer-facts { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; padding: 0; list-style: none; color: var(--text-muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .plan-answer-facts b { color: var(--text); }
    .plan-answer-label, .plan-answer-rest { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .plan-answer-split { display: grid; gap: var(--space-1); min-width: 0; }
    .plan-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .plan-bar .form-input, .plan-bar > .btn { box-sizing: border-box; min-height: var(--target-min); margin: 0; }
    .plan-bar .plan-search { flex: 1 1 14rem; min-width: 0; width: auto; }
    .plan-bar .segmented { flex: none; }
    .plan-more { min-width: var(--target-min); min-height: var(--target-min); }
    .plan-filter-panel { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); align-items: end; gap: var(--space-3); margin-top: var(--space-2); padding: var(--space-3); background: var(--surface); border-radius: var(--card-radius); box-shadow: var(--card-shadow); }
    .plan-filter-panel[hidden] { display: none; }
    .plan-filter-panel .filter-field { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .plan-filter-panel .filter-field label { font-size: var(--text-xs); color: var(--text-muted); }
    .plan-filter-panel .form-input { box-sizing: border-box; width: 100%; height: 2.25rem; font-size: var(--text-sm); }
    .plan-whatif { display: flex; align-items: center; gap: var(--space-1); min-height: var(--target-min); white-space: nowrap; font-size: var(--text-sm); }
    .plan-results { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .plan-results .filter-chips { margin: 0; padding-top: 0; border-top: 0; }
    .segmented.plan-show { flex-wrap: wrap; gap: var(--space-1); }
    .segmented.plan-show .segment { border-radius: 999px; }
    .plan-show .segment-count { font-weight: 400; color: inherit; }
    .plan-group { background: var(--surface); border-radius: var(--card-radius); box-shadow: var(--card-shadow); min-width: 0; }
    .plan-group-summary { display: flex; align-items: baseline; gap: var(--space-1); min-height: var(--target-min); padding: var(--space-2) var(--space-3); cursor: pointer; font-weight: 600; }
    .plan-group-title { white-space: nowrap; }
    .plan-group-count { color: var(--text-muted); font-weight: 400; }
    .plan-group-aside { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-weight: 400; font-size: var(--text-sm); }
    .plan-group[open] .plan-group-aside { white-space: normal; }
    .plan-row-list { margin: 0; padding: 0 0 var(--space-1); list-style: none; }
    .plan-empty { text-align: center; padding: var(--space-5) var(--space-3); color: var(--text-muted); }
    .plan-empty p { margin: 0 0 var(--space-3); }
    .plan-change-from-hint { margin: var(--space-2) 0 0; color: var(--text-muted); font-size: var(--text-sm); }
    @media (max-width: 767.98px) {
      .plan-bar .plan-search { flex-basis: 100%; }
      .plan-answer { padding: var(--space-3); }
    }
  `;
}

/** Change from (#2463): the row's ⋯ fills in the line and month; Save sets the amount from that month on */
function renderChangeFromDialog(): string {
  return createModal({
    id: "plan-change-from-modal",
    title: "Change from a month",
    titleId: "plan-change-from-title",
    size: "small",
    formId: "plan-change-from-form",
    submitButtonText: "Save",
    submitAttributes: { "data-testid": "plan-change-from-submit" },
    cancelAttributes: { "data-action": "plan-change-from-cancel" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "plan-change-from-title", "data-testid": "plan-change-from-dialog" },
    content: `
      <form id="plan-change-from-form" data-testid="plan-change-from-form">
        <div class="form-group">
          <label for="plan-change-from-amount">New amount</label>
          <input type="number" step="0.01" class="form-input" id="plan-change-from-amount" name="amount" required>
        </div>
        <p class="plan-change-from-hint" data-testid="plan-change-from-hint"></p>
      </form>`,
  });
}

function styles(): string {
  return `<style>
    ${getPeriodRowStyles()}
    ${getMonthPickerStyles()}
    ${getRatioBarStyles()}
    ${getFilterChipStyles()}
    ${getTransactionRowStyles()}
    ${getCompactRowStyles()}
    ${getRowMenuStyles()}
    ${getPlanRowStyles()}
    ${getBulkBarStyles()}
    ${getPlanItemsStyles()}
    ${getMatchModalStyles()}
  </style>${getModalStyles()}`;
}

// Arrived from Month's Update plan (#2464): the way back sits above the period row.
function renderBackLink(data: PlanItemsPageData): string {
  if (data.backTo !== "month") return "";
  return `<a class="plan-back-link" href="/api/month" hx-get="/api/month" hx-target="#main" hx-push-url="true" data-testid="plan-back-to-month">‹ Back to Trends</a>`;
}

const openUpdateAttribute = (data: PlanItemsPageData) => (data.openUpdate ? ` data-open-update="${data.openUpdate}"` : "");

export function renderForecastsView(data: PlanItemsPageData): string {
  const content = `
    ${styles()}
    <div class="plan-page" id="forecastContent" data-controller="plan-items" data-reload-url="${escapeHtml(pageUrl(data))}" data-no-scroll-to-top${assignAttributes(data.assign)}${openUpdateAttribute(data)}>
      ${renderBackLink(data)}
      ${renderPeriod(data)}
      ${hasNoPlan(data) ? "" : renderAnswer(data)}
      ${renderBar(data)}
      ${renderResults(data)}
    </div>
    ${generateForecastForm({ categories: data.categories, scenarios: data.scenarios })}
    ${generateMatchModal()}
    ${renderChangeFromDialog()}
    <script src="/month-header-controller.js"></script>
    <script src="/forecast-controller.js"></script>
    <script src="/bulk-label-controller.js"></script>
  `;
  return wrapWithNavigation("Plan items", content, "forecasts");
}
