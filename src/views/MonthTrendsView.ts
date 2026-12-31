import type { MonthTrends } from "../models/MonthTrends";
import { MONTH_TRENDS_RANGES } from "../models/MonthTrends";
import { monthWords, formatMonthDisplay } from "../utils/dateUtils";
import { escapeHtml, jsonAttr, wrapWithNavigation } from "./BaseView";
import { renderEmptyState } from "./components/EmptyState";
import { getRatioBarStyles } from "./components/RatioBar";
import { renderPeriodRow } from "./components/PeriodRow";
import { getRowMenuStyles, renderRowMenu, rowMenuItem } from "./components/RowMenu";
import { renderCashTrend, renderMoneyTrend } from "./month/MoneyTrend";
import { renderMonthsTable } from "./month/MonthsTable";
import { moneyDefinition } from "./month/monthLabels";
import { renderOverviewChart } from "./month/OverviewChart";
import { renderRatioTrend } from "./month/RatioTrend";
import { renderWantsWhereItGoes } from "./month/WantsWhereItGoes";
import { getMonthTrendsStyles } from "./month/MonthTrendsStyles";
import { getNeedsChangeStyles, renderNeedsCard } from "./month/NeedsChange";
import type { NeedsChangeOverview } from "../models/NeedsChange";
import { getCheckedInStyles } from "./components/CheckedIn";

export interface MonthTrendsPageData {
  trends: MonthTrends;
  today: string;
  // The Needs card with Try a change (#2582); absent with no budget rule or no money in.
  needs?: NeedsChangeOverview | null;
  // Said once after a plan change, with a link to the plan line it changed.
  status?: string;
  statusCategory?: string;
  undo?: PlanUndo;
  // Months behind that are checked in, ticked on their column (#2630).
  checkedIn?: string[];
  // The calendar year shown, sent back with a change of account types so the page keeps it (#2698).
  year?: number;
}

function renderRangeControl(range: number): string {
  const buttons = MONTH_TRENDS_RANGES.map(
    (option) =>
      `<button type="button" class="btn btn-secondary btn-sm segment" hx-put="/api/month/range" hx-vals="${jsonAttr({ range: String(option) })}" hx-target="#main" aria-pressed="${option === range}">${option} months</button>`,
  );
  return `<div class="segmented" role="group" aria-label="Months shown" data-testid="month-range">${buttons.join("")}</div>`;
}

function renderMenu(): string {
  return renderRowMenu(
    [rowMenuItem('data-action="print-month" data-testid="month-print"', "Print"), rowMenuItem('data-action="export-month-markdown" data-testid="month-export"', "Export Markdown")],
    { html: "⋯", label: "More for Trends", className: "btn btn-secondary btn-sm month-more" },
  );
}

function renderAccountTypeChecks(accountTypes: string[], year?: number): string {
  const types = [
    { value: "cash", label: "Cash" },
    { value: "credit", label: "Credit" },
    { value: "investment", label: "Investment" },
  ];
  const checks = types
    .map(
      ({ value, label }) =>
        `<label class="month-account-check"><input type="checkbox" name="accountTypes" value="${value}" ${accountTypes.includes(value) ? "checked" : ""} data-action="toggle-account-type">${label}</label>`,
    )
    .join("");
  return `<div class="month-account-types" data-testid="month-account-types" role="group" aria-label="Account types" hx-put="/api/month/account-types" hx-trigger="change" hx-include="this" hx-target="#main"${year === undefined ? "" : ` hx-vals="${jsonAttr({ year: String(year) })}"`}>${checks}</div>`;
}

function renderHeader(trends: MonthTrends, today: string, year?: number): string {
  return renderPeriodRow({
    idPrefix: "period",
    label: formatMonthDisplay(trends.thisMonth, "long"),
    relative: monthWords(trends.thisMonth, today),
    tabs: `<div class="month-tools">${renderRangeControl(trends.range)}${renderAccountTypeChecks(trends.accountTypes, year)}${renderMenu()}</div>`,
  });
}

/** What Undo needs to put a plan line back: its id, and its amount before an update (null for an added line) */
export interface PlanUndo {
  itemId: number;
  previousAmount: number | null;
}

function undoAttributes(undo?: PlanUndo): string {
  if (!undo) return "";
  const amount = undo.previousAmount === null ? "" : ` data-undo-amount="${undo.previousAmount}"`;
  return ` data-undo-item="${undo.itemId}"${amount}`;
}

function renderStatus(status?: string, category?: string, undo?: PlanUndo): string {
  if (!status) return "";
  const url = category ? `/api/forecasts?category=${encodeURIComponent(category)}` : "/api/forecasts";
  return `<p class="month-status" data-testid="month-status" role="status" tabindex="-1"${undoAttributes(undo)}>${escapeHtml(status)} <a href="${escapeHtml(url)}" hx-get="${escapeHtml(url)}" hx-target="#main" hx-push-url="true">See the plan line ›</a></p>`;
}

function hasMonths(trends: MonthTrends): boolean {
  return trends.months.some((month) => month.actual !== null || month.plan.moneyIn !== 0 || month.plan.spent !== 0);
}

function renderEmpty(): string {
  return renderEmptyState({ message: "Import transactions to see your months side by side.", actionLabel: "Import", actionUrl: "/api/import" });
}

/** The part a plan change swaps: the definition, a status line and the three sections */
export function renderMonthTrendsBody(data: MonthTrendsPageData): string {
  const { trends } = data;
  const sections = hasMonths(trends)
    ? `${renderOverviewChart(trends)}
      <div class="month-top">${renderRatioTrend(trends)}<div class="month-side">${renderMoneyTrend(trends)}${renderCashTrend(trends)}</div></div>
      ${renderNeedsCard(data.needs)}
      ${renderWantsWhereItGoes(trends.wants)}
      ${renderMonthsTable(trends, data.checkedIn)}`
    : renderEmpty();
  return `<div id="month-trends-body" class="month-trends-body">
    <p class="month-definition" data-testid="month-definition">${escapeHtml(moneyDefinition(data.trends.accountTypes))}</p>
    <div class="month-alert" data-testid="month-alert" aria-live="polite"></div>
    ${renderStatus(data.status, data.statusCategory, data.undo)}
    ${sections}
  </div>`;
}

/** Month (#2432): the overview chart, the ratio by month, money and cash, and the months side by side over one range */
export function renderMonthTrendsPage(data: MonthTrendsPageData): string {
  const content = `<style>${getRowMenuStyles()}${getMonthTrendsStyles()}${getRatioBarStyles()}${getNeedsChangeStyles()}${getCheckedInStyles()}</style>
    <div class="month-trends" data-controller="month-trends" data-month="${escapeHtml(data.trends.thisMonth)}">
      ${renderHeader(data.trends, data.today, data.year)}
      ${renderMonthTrendsBody(data)}
    </div>`;
  return wrapWithNavigation("Trends", content, "months");
}
