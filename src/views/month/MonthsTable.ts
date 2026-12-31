import { CELL_MARK_MIN, cellMark } from "../../models/MonthTrends";
import type { BucketLine, CategoryDrift, CategoryGroup, CategoryTrend, CellMark, MonthTrends, TrendMonth } from "../../models/MonthTrends";
import { escapeHtml, jsonAttr } from "../BaseView";
import { bucketColor } from "../components/BucketColor";
import { htmxLink } from "../components/MonthLensBar";
import { daysUrl } from "../days/DaysTabs";
import { renderSparkline } from "./Sparkline";
import { renderCheckedInLabel, renderReviewLink } from "../components/CheckedIn";
import { monthRelation, readsFromPlan, shortMonth, whole } from "./monthLabels";

interface CellFigures {
  actual: number | null;
  plan: number;
}

const MARK_GLYPH: Record<CellMark, string> = { over: "▲", under: "▼" };

// This month is part done: only a month already past its plan is marked, never one still short of it.
function markFor(month: TrendMonth, figures: CellFigures): CellMark | null {
  if (month.kind === "ahead") return null;
  const mark = cellMark(figures.actual, figures.plan);
  return month.kind === "current" && mark === "under" ? null : mark;
}

function renderMark(mark: CellMark, figures: CellFigures): string {
  const gap = Math.abs((figures.actual ?? 0) - figures.plan);
  return `<span class="month-mark"><span aria-hidden="true">${MARK_GLYPH[mark]}</span> ${whole(gap)} ${mark} plan</span>`;
}

function renderCell(month: TrendMonth, figures: CellFigures, markable: boolean): string {
  const at = `data-month="${month.month}"`;
  if (month.kind === "ahead") return `<td class="month-cell is-forecast" ${at}>${whole(figures.plan)}</td>`;
  const mark = markable ? markFor(month, figures) : null;
  const classes = `month-cell${month.kind === "current" ? " is-current" : ""}${mark ? ` is-${mark}` : ""}`;
  const shown = figures.actual === null ? `<span class="month-cell-none">—</span>` : whole(figures.actual);
  const plan = month.kind === "current" ? ` <span class="month-cell-plan is-forecast">/ ${whole(figures.plan)}</span>` : "";
  return `<td class="${classes}" ${at}>${shown}${plan}${mark ? renderMark(mark, figures) : ""}</td>`;
}

function renderHead(trends: MonthTrends, checkedIn: Set<string>): string {
  const columns = trends.months.map((month) => {
    const words = month.kind === "current" ? "so far / plan" : monthRelation(month.month, trends.thisMonth);
    const classes = `month-col${month.kind === "current" ? " is-current" : ""}${month.kind === "ahead" ? " is-forecast" : ""}`;
    const name = shortMonth(month.month, trends.thisMonth);
    const done = month.kind === "past" && checkedIn.has(month.month);
    const label = done ? renderCheckedInLabel(name) : escapeHtml(name);
    const review = done ? renderReviewLink(month.month) : "";
    return `<th scope="col" class="${classes}" data-month="${month.month}">${htmxLink(daysUrl({ month: month.month }), 'class="month-col-link" data-testid="month-col-link"', `<span class="month-col-name">${label}</span>`)}<span class="month-col-rel">${escapeHtml(words)}</span>${review}</th>`;
  });
  return `<thead><tr><th scope="col" class="month-row-label"><span class="sr-only">Line</span></th>${columns.join("")}<th scope="col" class="month-trend-col">Trend</th></tr></thead>`;
}

type MoneyLine = "moneyIn" | "spent" | "saved";

const MONEY_ROWS: { line: MoneyLine; label: string; markable: boolean }[] = [
  { line: "moneyIn", label: "Money in", markable: false },
  { line: "spent", label: "Spent", markable: true },
  { line: "saved", label: "Saved", markable: false },
];

function renderMoneyRow(row: (typeof MONEY_ROWS)[number], months: TrendMonth[]): string {
  const cells = months.map((month) => renderCell(month, { actual: month.actual ? month.actual[row.line] : null, plan: month.plan[row.line] }, row.markable));
  const values = months.map((month) => (readsFromPlan(month) ? month.plan[row.line] : month.actual?.[row.line] ?? null));
  return `<tr class="month-money-row" data-line="${row.line}"><th scope="row" class="month-row-label">${row.label}</th>${cells.join("")}<td class="month-trend-cell">${renderSparkline(values, { width: 72, height: 22, stroke: "var(--accent)" })}</td></tr>`;
}

function shareFor(month: TrendMonth, bucket: string): string {
  const split = readsFromPlan(month) ? month.split.plan : month.split.actual;
  const share = split?.find((s) => s.bucket === bucket)?.share;
  return share === null || share === undefined ? "—" : `${Math.round(share)}%`;
}

function renderGroupRow(line: BucketLine, months: TrendMonth[]): string {
  const cells = months.map((month) => `<td class="month-cell month-share${month.kind === "ahead" ? " is-forecast" : ""}" data-month="${month.month}">${shareFor(month, line.bucket)}</td>`);
  const swatch = `<span class="month-key-swatch" style="background:${bucketColor(line.bucket, line.colorCode)}" aria-hidden="true"></span>`;
  return `<tr class="month-group-row" data-bucket="${escapeHtml(line.bucket)}"><th scope="row" class="month-row-label">${swatch}${escapeHtml(line.bucket)} <span class="month-group-line">line ${line.line}%</span></th>${cells.join("")}<td class="month-trend-cell month-group-note">of money in</td></tr>`;
}

// Update plan opens the line's dialog on Plan items, with the month's Off plan lines and a way back (#2464).
function updatePlanUrl(lineId: number, thisMonth: string): string {
  return `/api/forecasts?${new URLSearchParams({ month: thisMonth, show: "off-plan", update: String(lineId), back: "month" }).toString()}`;
}

function actionButton(category: CategoryTrend, thisMonth: string): string {
  if (!category.action || !category.drift) return "";
  const amount = whole(Math.round(category.drift.average));
  if (category.action === "update" && category.planLineId) {
    const href = escapeHtml(updatePlanUrl(category.planLineId, thisMonth));
    return `<a class="btn btn-secondary btn-sm month-plan-action" data-testid="month-plan-line" href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true">Update plan to ${amount}</a>`;
  }
  const label = category.action === "add" ? `Add to plan at ${amount}` : `Update plan to ${amount}`;
  return `<button type="button" class="btn btn-secondary btn-sm month-plan-action" data-testid="month-plan-line" hx-post="/api/month/plan-line" hx-vals="${jsonAttr({ category: category.category })}" hx-target="#month-trends-body" hx-swap="outerHTML">${label}</button>`;
}

function steadyWord(steady: boolean | null): string {
  if (steady === null) return "";
  return `<span class="month-steady">${steady ? "steady" : "varies"}</span>`;
}

function categoryCells(category: CategoryTrend, trends: MonthTrends, color: string): { cells: string; trend: string } {
  const byMonth = new Map(category.months.map((m) => [m.month, m]));
  const cells = trends.months.map((month) => {
    const figures = byMonth.get(month.month) ?? { actual: null, plan: 0 };
    return renderCell(month, { actual: figures.actual, plan: figures.plan }, true);
  });
  const values = trends.months.map((month) => {
    const figures = byMonth.get(month.month);
    return readsFromPlan(month) ? figures?.plan ?? null : figures?.actual ?? null;
  });
  return { cells: cells.join(""), trend: `${renderSparkline(values, { width: 72, height: 22, stroke: color })}${steadyWord(category.steady)}` };
}

function renderCategoryRow(category: CategoryTrend, trends: MonthTrends, color: string, parent?: string): string {
  const { cells, trend } = categoryCells(category, trends, color);
  const attrs = parent === undefined ? "" : ` data-parent="${escapeHtml(parent)}" hidden`;
  return `<tr class="month-category-row${parent === undefined ? "" : " month-child-row"}" data-category="${escapeHtml(category.category)}"${attrs}><th scope="row" class="month-row-label"><span class="month-category-name">${escapeHtml(category.category)}</span>${actionButton(category, trends.thisMonth)}</th>${cells}<td class="month-trend-cell">${trend}</td></tr>`;
}

const DRIFT_WORDS: Record<CategoryDrift["kind"], string> = { over: "Over plan", under: "Under plan", unplanned: "No plan line" };

function driftWords(drift: CategoryDrift | null): string {
  return drift ? `<span class="month-group-drift" data-testid="month-group-drift">${DRIFT_WORDS[drift.kind]} ${drift.monthsRunning} months running</span>` : "";
}

// A parent's row opens its children, closed by default; the whole name is the button (#2767).
function renderParentRows(group: CategoryGroup, trends: MonthTrends, color: string): string {
  const { cells, trend } = categoryCells(group, trends, color);
  const name = escapeHtml(group.category);
  const label = escapeHtml(`${group.category}, ${group.children.length} categories`);
  const toggle = `<button type="button" class="month-group-toggle" data-action="toggle-category-group" data-testid="month-group-toggle" aria-expanded="false" aria-label="${label}"><span class="month-group-marker" aria-hidden="true"></span><span class="month-category-name">${name}</span></button>`;
  const parent = `<tr class="month-category-row month-group-parent" data-group="${name}" data-category="${name}"><th scope="row" class="month-row-label">${toggle}${driftWords(group.drift)}</th>${cells}<td class="month-trend-cell">${trend}</td></tr>`;
  return parent + group.children.map((child) => renderCategoryRow(child, trends, color, group.category)).join("");
}

const renderGroupOrRow = (group: CategoryGroup, trends: MonthTrends, color: string): string =>
  group.children.length > 0 ? renderParentRows(group, trends, color) : renderCategoryRow(group, trends, color);

function renderBucketRows(trends: MonthTrends): string {
  return trends.lines
    .filter((line) => !/^savings$/i.test(line.bucket))
    .map((line) => {
      const rows = trends.groups.filter((group) => group.bucket === line.bucket);
      const color = bucketColor(line.bucket, line.colorCode);
      return `<tbody class="month-bucket">${renderGroupRow(line, trends.months)}${rows.map((row) => renderGroupOrRow(row, trends, color)).join("")}</tbody>`;
    })
    .join("");
}

/** N6's months side by side: money first, then each Needs and Wants category, months as columns */
export function renderMonthsTable(trends: MonthTrends, checkedIn: string[] = []): string {
  const money = MONEY_ROWS.map((row) => renderMoneyRow(row, trends.months)).join("");
  return `<section class="card month-card" data-testid="month-side-by-side" aria-labelledby="month-table-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-table-title">Months side by side</h2><span class="month-card-note">plan months in italics · ▲ over, ▼ under the plan by ${whole(CELL_MARK_MIN)} or more${checkedIn.length ? " · A tick: checked in." : ""}</span></div>
    <div class="month-table-frame" role="region" aria-labelledby="month-table-title" tabindex="0" data-testid="month-table-frame">
      <table class="month-table">
        <caption class="sr-only">Money in, spent, saved and each Needs and Wants category by month against the plan</caption>
        ${renderHead(trends, new Set(checkedIn))}
        <tbody class="month-money">${money}</tbody>
        ${renderBucketRows(trends)}
      </table>
    </div>
  </section>`;
}
