import { yearPageUrl } from "../models/YearPage";
import { escapeHtml, formatMoney, getAmountClass, plural, wrapWithNavigation } from "./BaseView";
import { getAssumedBucketBadge, getBucketBadge, getFrequencyBadge } from "./components/Badges";
import { renderPurposeLine } from "./components/PurposeLine";
import { formatMonthDisplay } from "../utils/dateUtils";
import { frequencyCounts } from "../models/PlanImport";
import type { PlanImportPreview, PlanImportPreviewItem, PlanImportResult, PlanImportRow } from "../models/PlanImport";

export const PLAN_IMPORT_URL = "/api/forecasts/import";
const PAGE_URL = PLAN_IMPORT_URL;
const STEP_TARGET = "#plan-import-step";

interface FlowOptions {
  fromFirstRun: boolean;
}

function fromField(options: FlowOptions): string {
  return options.fromFirstRun ? `<input type="hidden" name="from" value="first-run">` : "";
}

function getPlanImportStyles(): string {
  return `<style>
      .plan-import { display: flex; flex-direction: column; gap: var(--space-3); max-width: 960px; }
      .plan-import p { margin: 0; }
      .plan-import-intro, .plan-import-note { color: var(--text-muted); }
      .plan-import-note { font-size: var(--text-sm); }
      .plan-import-help ul { margin: var(--space-2) 0 0; padding-left: var(--space-5); }
      .plan-import-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); }
      .plan-import-form .form-group { margin: 0; }
      .plan-import-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
      .plan-import-rows { margin: var(--space-1) 0 0; padding-left: var(--space-5); }
      .plan-import-table { width: 100%; border-collapse: collapse; }
      .plan-import-table th, .plan-import-table td { padding: var(--space-2); border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
      .plan-import-table .amount-cell { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .plan-import-table .row-category, .plan-import-table .sheet-bucket { display: block; color: var(--text-muted); font-size: var(--text-sm); }
      .plan-import-table .cell-label { display: none; }
      @media (max-width: 767.98px) {
        .plan-import-table thead { display: none; }
        .plan-import-table tr { display: grid; grid-template-areas: "label amount" "meta meta" "start end" "bucket bucket"; grid-template-columns: 1fr auto; gap: var(--space-1) var(--space-2); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
        .plan-import-table td { border: 0; padding: 0; }
        .plan-import-table .label-cell { grid-area: label; }
        .plan-import-table .amount-cell { grid-area: amount; }
        .plan-import-table .meta-cell { grid-area: meta; }
        .plan-import-table .start-cell { grid-area: start; }
        .plan-import-table .end-cell { grid-area: end; }
        .plan-import-table .bucket-cell { grid-area: bucket; }
        .plan-import-table .cell-label { display: inline; color: var(--text-muted); margin-right: var(--space-1); }
      }
    </style>`;
}

function renderHelp(): string {
  return `<details class="plan-import-help" data-testid="plan-import-help">
      <summary>What the file needs</summary>
      <p class="plan-import-note">A CSV saved from Excel, Numbers, LibreOffice or Google Sheets, in one of two layouts:</p>
      <ul class="plan-import-note">
        <li><strong>One row per item</strong> with Name (or Category), Amount and Frequency (monthly, quarterly, yearly or once), and optionally Category, Bucket, Start month and End month. This is the layout of the free plan template.</li>
        <li><strong>One row per item with a column per month</strong> (2027-01 or Jan 2027). The same amount every month reads as monthly, every third month as quarterly, one month as yearly, or one-time when the sheet also shows that month a year on.</li>
      </ul>
      <p class="plan-import-note">Positive amounts are income, negative amounts are expenses. An item already in your plan is skipped, so importing the same file twice adds nothing.</p>
    </details>`;
}

function renderUploadForm(options: FlowOptions): string {
  return `<form class="plan-import-form" hx-post="${PAGE_URL}/preview" hx-encoding="multipart/form-data"
        hx-target="${STEP_TARGET}" hx-swap="innerHTML" hx-disabled-elt="find button[type='submit']" data-testid="plan-import-form">
      <div class="form-group">
        <label for="plan-import-file">Your plan, saved as CSV</label>
        <input type="file" id="plan-import-file" name="file" accept=".csv,text/csv" required class="form-input" data-testid="plan-import-file">
      </div>
      ${fromField(options)}
      <button type="submit" class="btn btn-primary" data-testid="plan-import-preview-submit">Show what's in it</button>
    </form>`;
}

/** The plan import page: what it reads, the upload, and the slot the preview and result take (#1039) */
export function renderPlanImportPage(options: FlowOptions): string {
  const content = `
    ${getPlanImportStyles()}
    <div class="plan-import" data-controller="plan-import" data-error-target="#plan-import-error" data-testid="plan-import">
      ${renderPurposeLine("plan-import")}
      <p class="plan-import-intro">fi-fore lists every item it finds before anything is saved.</p>
      ${renderHelp()}
      <div id="plan-import-error" data-testid="plan-import-error"></div>
      <div id="plan-import-step">${renderUploadForm(options)}</div>
    </div>
    <script src="/plan-import-controller.js"></script>
  `;
  return wrapWithNavigation("Import your plan", content, "forecasts");
}

function bucketCell(item: PlanImportPreviewItem): string {
  if (item.bucket.kind === "income") return "Income";
  const badge = item.bucket.assumed ? getAssumedBucketBadge(item.bucket.name) : getBucketBadge(item.bucket.name);
  const differs = item.sheetBucket && item.sheetBucket !== item.bucket.name;
  return `${badge}${differs ? `<small class="sheet-bucket" data-testid="plan-import-sheet-bucket">Sheet says ${escapeHtml(item.sheetBucket!)}; ${escapeHtml(item.category)} counts toward ${escapeHtml(item.bucket.name)}</small>` : ""}`;
}

function monthCell(cls: string, label: string, month: string | null): string {
  return `<td class="${cls}"><span class="cell-label">${label}</span>${month ? escapeHtml(formatMonthDisplay(month)) : "—"}</td>`;
}

function renderItemRow(item: PlanImportPreviewItem): string {
  const name = item.title || item.name;
  const category = item.category !== name ? `<small class="row-category">${escapeHtml(item.category)}</small>` : "";
  return `<tr data-testid="plan-import-item">
      <td class="label-cell">${escapeHtml(name)}${category}</td>
      <td class="amount-cell is-forecast ${getAmountClass(item.amount)}">${formatMoney(item.amount)}</td>
      <td class="meta-cell">${getFrequencyBadge(item)}</td>
      ${monthCell("start-cell", "Starts", item.startMonth)}
      ${monthCell("end-cell", "Ends", item.endMonth)}
      <td class="bucket-cell">${bucketCell(item)}</td>
    </tr>`;
}

function renderItemTable(items: PlanImportPreviewItem[]): string {
  if (items.length === 0) return "";
  return `<table class="plan-import-table" data-testid="plan-import-items">
      <thead><tr>
        <th scope="col">Item</th><th scope="col" class="amount-cell">Amount</th><th scope="col">Frequency</th>
        <th scope="col">Starts</th><th scope="col">Ends</th><th scope="col">Bucket</th>
      </tr></thead>
      <tbody>${items.map(renderItemRow).join("")}</tbody>
    </table>`;
}

function rowList(rows: PlanImportRow[]): string {
  return `<ul class="plan-import-rows">${rows.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.reason)}</li>`).join("")}</ul>`;
}

function renderRejected(rows: PlanImportRow[]): string {
  if (rows.length === 0) return "";
  return `<div class="alert alert-warning" role="status" data-testid="plan-import-rejected">
      <strong>${plural(rows.length, "row", "rows")} couldn't be read and won't be added:</strong>
      ${rowList(rows)}
      <p>Fix ${rows.length === 1 ? "it" : "them"} in the sheet and drop it in again, or add ${rows.length === 1 ? "it" : "them"} on the Plan items page.</p>
    </div>`;
}

function renderDuplicates(rows: PlanImportRow[]): string {
  if (rows.length === 0) return "";
  return `<div class="plan-import-note" data-testid="plan-import-duplicates">
      <p>${rows.length} already in your plan or repeated in the file, so ${rows.length === 1 ? "it is" : "they are"} skipped:</p>
      ${rowList(rows)}
    </div>`;
}

function renderSummary(preview: PlanImportPreview): string {
  const count = preview.items.length;
  const found = count > 0
    ? `Found ${plural(count, "plan item", "plan items")}: ${frequencyCounts(preview.items)}.`
    : "No new plan items in this file.";
  const above = preview.rowsAboveHeader > 0
    ? `<p class="plan-import-note" data-testid="plan-import-above-header">${plural(preview.rowsAboveHeader, "row", "rows")} above the column headers read as a title, not plan items.</p>`
    : "";
  return `<p data-testid="plan-import-summary"><strong>${found}</strong></p>${above}`;
}

function anotherFileButton(options: FlowOptions, primary = false): string {
  const url = `${PAGE_URL}${options.fromFirstRun ? "?from=first-run" : ""}`;
  return `<button type="button" class="btn ${primary ? "btn-primary" : "btn-secondary"}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="plan-import-another">Choose another file</button>`;
}

function renderAcceptForm(count: number, sessionId: string, options: FlowOptions): string {
  return `<form class="plan-import-actions" hx-post="${PAGE_URL}/accept" hx-target="${STEP_TARGET}" hx-swap="innerHTML" hx-disabled-elt="find button[type='submit']">
      <input type="hidden" name="sessionId" value="${escapeHtml(sessionId)}">
      ${fromField(options)}
      <button type="submit" class="btn btn-primary" data-testid="plan-import-accept">Add ${plural(count, "plan item", "plan items")}</button>
      ${anotherFileButton(options)}
    </form>`;
}

/** What the file holds: the items it would add with frequency and bucket, the rows skipped, and the rows it couldn't read (#1039) */
export function renderPlanImportPreview(preview: PlanImportPreview, options: FlowOptions & { sessionId: string | null }): string {
  if (preview.problem) {
    return `<div class="alert alert-error" role="alert" data-testid="plan-import-problem">${escapeHtml(preview.problem)}</div>
      <div class="plan-import-actions">${anotherFileButton(options, true)}</div>`;
  }
  const accept = preview.items.length > 0 && options.sessionId
    ? renderAcceptForm(preview.items.length, options.sessionId, options)
    : `<div class="plan-import-actions">${anotherFileButton(options, true)}</div>`;
  return `<section class="plan-import" data-testid="plan-import-preview">
      ${renderSummary(preview)}
      ${renderRejected(preview.rejected)}
      ${renderDuplicates(preview.duplicates)}
      ${renderItemTable(preview.items)}
      ${accept}
    </section>`;
}

function chargesMonth(result: PlanImportResult, currentMonth: string): string {
  return result.firstMonth && result.firstMonth > currentMonth ? result.firstMonth : currentMonth;
}

function resultLinks(result: PlanImportResult, options: FlowOptions & { currentMonth: string }): string {
  const month = chargesMonth(result, options.currentMonth);
  const charges = yearPageUrl(Number(month.slice(0, 4)));
  const next = options.fromFirstRun
    ? `<a class="btn btn-primary" href="/first-run/connect" data-testid="plan-import-next-first-run">Connect your bank next</a>`
    : "";
  return `<div class="plan-import-actions">
      ${next}
      <a class="btn btn-secondary" href="${escapeHtml(charges)}" hx-get="${escapeHtml(charges)}" hx-target="#main" hx-push-url="true" data-testid="plan-import-charges">See ${escapeHtml(month.slice(0, 4))} in Outlook</a>
      <a class="btn btn-secondary" href="/api/forecasts" hx-get="/api/forecasts" hx-target="#main" hx-push-url="true" data-testid="plan-import-forecasts">Open the Plan items page</a>
    </div>`;
}

/** After Accept: what was added, the way to see it, and the ids the controller's Undo removes (#1039) */
export function renderPlanImportResult(result: PlanImportResult, options: FlowOptions & { currentMonth: string }): string {
  const count = result.createdIds.length;
  if (count === 0) {
    return `<div class="alert alert-info" role="status" data-testid="plan-import-nothing-new">Nothing new to add: every item in this file is already in your plan.</div>
      ${resultLinks(result, options)}`;
  }
  return `<section class="plan-import" data-testid="plan-import-done" data-created-ids="${escapeHtml(JSON.stringify(result.createdIds))}">
      <div class="alert alert-success" role="status" data-testid="plan-import-added">Added ${plural(count, "plan item", "plan items")} to your plan.</div>
      ${resultLinks(result, options)}
    </section>`;
}
