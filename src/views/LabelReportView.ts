import { escapeHtml, formatMoney, wrapWithNavigation } from "./BaseView";
import { LABEL_REPORT_PAGE_ROWS, comparisonSentence, remainingFigure, type LabelReport, type LabelReportReading, type LabelReportPlanLine, type LabelReportRange } from "../models/LabelReport";
import { renderPurposeLine } from "./components/PurposeLine";
import { renderEmptyState } from "./components/EmptyState";
import { renderRowMenu, getRowMenuStyles } from "./components/RowMenu";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { getCompactRowStyles, renderTransactionsPageGlanceRow, type TransactionsPageRow } from "./components/TransactionsPageRow";
import { htmxLink } from "./components/MonthLensBar";
import { formatDateLocal, formatMonthDisplay } from "../utils/dateUtils";

// One label over a date range: what it spent against its plan, its transactions, and three downloads (#1143).
export interface LabelReportPageData {
  labels: string[];
  range: LabelReportRange;
  selected: string | null;
  report: LabelReport | null;
  rows: TransactionsPageRow[];
  problem?: string;
}

const PAGE_URL = "/api/label-report";

function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

function labelTransactionsUrl(label: string, from: string, to: string): string {
  return `/api/transactions?${query({ label, dateFrom: from, dateTo: to })}`;
}

// Each row opens Transactions on its own day under the label, the row marked there.
function linkedRow(label: string, row: TransactionsPageRow): TransactionsPageRow {
  const { date, transaction_id: id } = row.transaction;
  return { ...row, href: `${labelTransactionsUrl(label, date, date)}&${query({ highlight: String(id) })}` };
}

function renderPicker({ labels, range, selected }: LabelReportPageData): string {
  const options = labels
    .map((name) => `<option value="${escapeHtml(name)}"${name === selected ? " selected" : ""}>${escapeHtml(name)}</option>`)
    .join("");
  const prompt = selected ? "" : `<option value="" selected disabled>Choose a label</option>`;
  return `<form class="card label-report-form" role="search" method="get" action="${PAGE_URL}" hx-get="${PAGE_URL}" hx-target="#main" hx-push-url="true" hx-trigger="submit, change from:#label-report-label" data-testid="label-report-form">
      <div class="form-group">
        <label class="form-label" for="label-report-label">Label</label>
        <select class="form-input" id="label-report-label" name="label" required>${prompt}${options}</select>
      </div>
      <div class="form-group">
        <label class="form-label" for="label-report-from">From</label>
        <input class="form-input" type="date" id="label-report-from" name="from" value="${escapeHtml(range.from)}" required>
      </div>
      <div class="form-group">
        <label class="form-label" for="label-report-to">To</label>
        <input class="form-input" type="date" id="label-report-to" name="to" value="${escapeHtml(range.to)}" required>
      </div>
      <button type="submit" class="btn btn-primary" data-testid="label-report-show">Show</button>
    </form>`;
}

function exportMenu(report: LabelReport): string {
  const params = query({ label: report.label, from: report.range.from, to: report.range.to });
  const item = (format: string, words: string) =>
    `<a class="row-menu-item" role="menuitem" href="${PAGE_URL}/export.${format}?${escapeHtml(params)}" data-testid="label-report-export-${format}">${words}</a>`;
  return renderRowMenu([item("csv", "CSV"), item("xlsx", "Excel (.xlsx)"), item("pdf", "PDF receipt")], {
    html: `Export <span aria-hidden="true">▾</span>`,
  });
}

function fact(name: string, value: string, note = ""): string {
  const extra = note ? `<span class="label-report-fact-note">${escapeHtml(note)}</span>` : "";
  return `<div class="label-report-fact"><dt>${name}</dt><dd><span class="label-report-fact-value">${value}</span>${extra}</dd></div>`;
}

function remainingFact(remaining: number): string {
  const { name, amount } = remainingFigure(remaining);
  return fact(name, formatMoney(amount));
}

function moneyInFact({ moneyIn, plannedIn }: LabelReport["totals"]): string {
  if (moneyIn === 0 && plannedIn === null) return "";
  return fact("Money in", formatMoney(moneyIn), plannedIn === null ? "" : `planned ${formatMoney(plannedIn)}`);
}

function renderFacts(report: LabelReport): string {
  const { planned, remaining } = report.totals;
  const spending = planned === null || remaining === null ? "" : `${fact("Planned", formatMoney(planned))}${remainingFact(remaining)}`;
  const facts = spending + moneyInFact(report.totals);
  const none = report.planLines.length === 0 ? `<p class="label-report-note" data-testid="label-report-no-plan">No plan item with this label falls in this range.</p>` : "";
  return `${facts ? `<dl class="label-report-facts">${facts}</dl>` : ""}${none}`;
}

function renderAnswer(report: LabelReport): string {
  const reading = `${escapeHtml(report.label)}: ${formatMoney(report.totals.spent)} spent from ${formatDateLocal(report.range.from)} to ${formatDateLocal(report.range.to)}.`;
  const plan = renderFacts(report);
  return `<section class="card label-report-answer" data-testid="label-report-answer" aria-labelledby="label-report-reading">
      <div class="label-report-answer-top">
        <p class="label-report-reading" id="label-report-reading">${reading}</p>
        ${exportMenu(report)}
      </div>
      ${plan}
    </section>`;
}

function transfersNote(count: number): string {
  if (count === 0) return "";
  const words = `${count} ${count === 1 ? "transfer" : "transfers"} between your accounts with this label ${count === 1 ? "isn't" : "aren't"} counted.`;
  return `<p class="label-report-note" data-testid="label-report-transfers">${words}</p>`;
}

function shownNote(count: number): string {
  if (count <= LABEL_REPORT_PAGE_ROWS) return "";
  return `<p class="label-report-note" data-testid="label-report-shown">Showing the latest ${LABEL_REPORT_PAGE_ROWS}. Open them all in Transactions, or download them.</p>`;
}

function renderTransactions(report: LabelReport, rows: TransactionsPageRow[]): string {
  const { label, range } = report;
  const count = report.transactions.length;
  const all = htmxLink(labelTransactionsUrl(label, range.from, range.to), `class="label-report-link" data-testid="label-report-all"`, "Open in Transactions ›");
  const list = rows.length
    ? `<ul class="txn-row-list label-report-list">${rows.map((row) => renderTransactionsPageGlanceRow(linkedRow(label, row))).join("")}</ul>`
    : `<p class="label-report-note">No transactions carry this label in this range.</p>`;
  return `<section class="card label-report-section" aria-labelledby="label-report-transactions-title" data-testid="label-report-transactions">
      <div class="label-report-section-head"><h2 id="label-report-transactions-title">${count} ${count === 1 ? "transaction" : "transactions"}</h2>${all}</div>
      ${transfersNote(report.transfersLeftOut)}
      ${shownNote(count)}
      ${list}
    </section>`;
}

function planLine(line: LabelReportPlanLine): string {
  const times = line.occurrences === 1 ? "once" : `${line.occurrences} times`;
  const kind = line.income ? " · money in" : "";
  return `<li class="label-report-plan-line"><span>${escapeHtml(line.name)}</span><span class="label-report-plan-how">${escapeHtml(line.frequency)}, ${times} in this range${kind}</span><span class="label-report-plan-total">${formatMoney(line.total)}</span></li>`;
}

function renderPlanLines(report: LabelReport): string {
  if (report.planLines.length === 0) return "";
  return `<section class="card label-report-section" aria-labelledby="label-report-plan-title" data-testid="label-report-plan">
      <div class="label-report-section-head"><h2 id="label-report-plan-title">Planned</h2></div>
      <ul class="label-report-plan">${report.planLines.map(planLine).join("")}</ul>
    </section>`;
}

function readingFacts(reading: LabelReportReading): string {
  const { planned, remaining } = reading;
  const plan = planned === null || remaining === null ? "" : `${fact("Planned", formatMoney(planned))}${remainingFact(remaining)}`;
  return `<dl class="label-report-facts">${fact("Spent", formatMoney(reading.spent))}${plan}</dl>`;
}

function monthRow(month: NonNullable<LabelReport["comparison"]>["months"][number]): string {
  const cell = (value: number) => `<td class="label-report-month-money">${formatMoney(value)}</td>`;
  const mark = month.labelSpent === 0 ? "" : ` class="label-report-month-hit"`;
  return `<tr${mark} data-testid="label-report-month"><th scope="row">${escapeHtml(formatMonthDisplay(month.month))}</th>${cell(month.labelSpent)}${cell(month.withSpent)}${cell(month.withoutSpent)}</tr>`;
}

// What the whole range spent against the whole plan, as it happened and with the label's rows and plan items left out (#2289).
function renderComparison(report: LabelReport): string {
  const { comparison } = report;
  const sentence = comparisonSentence(report);
  if (!comparison || !sentence) return "";
  return `<section class="card label-report-section" aria-labelledby="label-report-compare-title" data-testid="label-report-comparison">
      <div class="label-report-section-head"><h2 id="label-report-compare-title">With and without ${escapeHtml(report.label)}</h2></div>
      <p class="label-report-reading" data-testid="label-report-comparison-sentence">${escapeHtml(sentence)}</p>
      <div class="label-report-readings">
        <section aria-labelledby="label-report-with" data-testid="label-report-with"><h3 id="label-report-with">With ${escapeHtml(report.label)}</h3>${readingFacts(comparison.with)}</section>
        <section aria-labelledby="label-report-without" data-testid="label-report-without"><h3 id="label-report-without">Without ${escapeHtml(report.label)}</h3>${readingFacts(comparison.without)}</section>
      </div>
      <div class="label-report-months-wrap"><table class="label-report-months">
        <caption class="label-report-note">Spent each month</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">${escapeHtml(report.label)}</th><th scope="col">With</th><th scope="col">Without</th></tr></thead>
        <tbody>${comparison.months.map(monthRow).join("")}</tbody>
      </table></div>
    </section>`;
}

function renderBody(data: LabelReportPageData): string {
  if (data.labels.length === 0) {
    return renderEmptyState({
      message: "No labels yet. Add one to a transaction or plan item, then see its total here.",
      actionLabel: "Open Transactions",
      actionUrl: "/api/transactions",
    });
  }
  const alert = data.problem
    ? `<div class="alert alert-error" role="alert" data-testid="label-report-problem">${escapeHtml(data.problem)}</div>`
    : "";
  const picker = `${alert}${renderPicker(data)}`;
  if (!data.report) return `${picker}<p class="label-report-note">Choose a label to see what it spent.</p>`;
  return `${picker}${renderAnswer(data.report)}${renderComparison(data.report)}${renderTransactions(data.report, data.rows)}${renderPlanLines(data.report)}`;
}

function getLabelReportStyles(): string {
  return `
    <style>
      ${getTransactionRowStyles()}
      ${getCompactRowStyles()}
      ${getRowMenuStyles()}
      .label-report { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) 0; min-width: 0; }
      .label-report-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); padding: var(--space-4); }
      .label-report-form .form-group { margin: 0; min-width: 160px; }
      .label-report-answer { display: grid; gap: var(--space-3); padding: var(--space-4); min-width: 0; }
      .label-report-answer-top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); justify-content: space-between; }
      .label-report-reading { margin: 0; font-size: var(--text-lg); line-height: 1.4; overflow-wrap: anywhere; }
      .label-report-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: var(--space-2); margin: 0; }
      .label-report-fact { display: flex; flex-direction: column; gap: 2px; padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); }
      .label-report-fact dt { font-size: var(--text-xs); font-weight: 700; color: var(--text-muted); }
      .label-report-fact dd { margin: 0; }
      .label-report-fact-value { font-size: var(--text-lg); font-weight: 700; font-variant-numeric: tabular-nums; }
      .label-report-fact-note { font-size: var(--text-xs); color: var(--text-muted); }
      .label-report-note { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
      .label-report-section { display: grid; gap: var(--space-2); padding: var(--space-4); min-width: 0; }
      .label-report-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
      .label-report-section-head h2 { margin: 0; font-size: var(--text-md, 1.1em); }
      .label-report-link { color: var(--accent-hover); }
      .label-report-list { list-style: none; margin: 0; padding: 0; }
      .label-report-readings { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--space-3); }
      .label-report-readings h3 { margin: 0 0 var(--space-2); font-size: var(--text-sm); }
      .label-report-months-wrap { overflow-x: auto; max-width: 100%; }
      .label-report-months { width: 100%; border-collapse: collapse; font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
      .label-report-months caption { text-align: left; padding-bottom: var(--space-1); }
      .label-report-months th, .label-report-months td { padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--border); white-space: nowrap; }
      .label-report-months thead th { text-align: right; color: var(--text-muted); font-size: var(--text-xs); }
      .label-report-months thead th:first-child, .label-report-months tbody th { text-align: left; font-weight: 400; }
      .label-report-month-money { text-align: right; }
      .label-report-month-hit th, .label-report-month-hit td { font-weight: 700; }
      .label-report-plan { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
      .label-report-plan-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px var(--space-3); }
      .label-report-plan-how { grid-column: 1; color: var(--text-muted); font-size: var(--text-sm); }
      .label-report-plan-total { grid-column: 2; grid-row: 1; text-align: right; font-variant-numeric: tabular-nums; }
    </style>`;
}

export function renderLabelReportPage(data: LabelReportPageData): string {
  const content = `${getLabelReportStyles()}
    ${renderPurposeLine("label-report")}
    <div class="label-report" data-testid="label-report">${renderBody(data)}</div>`;
  return wrapWithNavigation("Label report", content, "label-report");
}
