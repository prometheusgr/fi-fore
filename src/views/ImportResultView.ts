import { escapeHtml, plural } from "./BaseView";
import { formatMonthDisplay } from "../utils/dateUtils";
import { toSortUrl } from "../models/CategoriesPage";
import {
  MERCHANTS_LINK_LABEL,
  uncategorizedSentence,
} from "./components/MerchantList";
import { PLAN_HISTORY_URL } from "./ForecastsView";

const NEEDS_REVIEW_URL = "/days?tab=review";

export interface ImportResultViewData {
  added: number;
  /** Stored rows without an account that the import assigned (#424). */
  assigned?: number;
  duplicates: number;
  invalid: number;
  /** New rows a category rule filed under its category (#537). */
  categorizedByRules?: number;
  /** New rows their account's default category filed after rules (#2686). */
  filedByAccountDefault?: number;
  /** New rows still needing a category after rules, and the days they span (#756). */
  uncategorized?: number;
  importedFrom?: string;
  importedTo?: string;
  /** The accounts the rows went to, by name. */
  accountNames?: string[];
  /** Rendered in the separate Import window, which cannot show the app's pages itself (#509). */
  standalone?: boolean;
  /** New rows older than their account's earliest stored row (#1113). */
  historyCount?: number;
  /** Recurring items in the history the plan does not cover yet (#507). */
  recurringCount?: number;
  /** The rows this import added, as one batch the Undo notice takes back (#1114). */
  importBatchId?: number;
  /** Plain lines after the counts, such as what became of a folder's files (#2476). */
  notes?: string[];
}

/** One link when the history holds repeating charges the plan lacks (#507, #2158) */
export function recurringLine(count: number, standalone: boolean): string {
  if (count <= 0) return "";
  const words = count === 1 ? "1 repeating charge isn't in your plan" : `${count} repeating charges aren't in your plan`;
  return `<p class="import-result-line">${appLink(PLAN_HISTORY_URL, `${words} ›`, "import-recurring-link", standalone, "")}</p>`;
}

// History never enters Needs Review, so only the newer rows can.
function historyResultLine(data: ImportResultViewData): string | null {
  const history = data.historyCount ?? 0;
  if (history <= 0 || !data.importedFrom || !data.importedTo) return null;
  const span = `${formatMonthDisplay(data.importedFrom.slice(0, 7))} → ${formatMonthDisplay(data.importedTo.slice(0, 7))}`;
  return `<span data-testid="import-history-result">Added ${plural(data.added, "transaction", "transactions")}, ${span}. ${data.added - history} in Needs Review.</span>`;
}

function addedTo(names: string[] | undefined): string {
  if (!names || names.length === 0) return "";
  return names.length === 1 ? ` to ${escapeHtml(names[0])}` : ` across ${names.length} accounts`;
}

function addedWords(data: ImportResultViewData): string {
  return historyResultLine(data) ?? (data.added > 0 ? `${data.added} added${addedTo(data.accountNames)}` : "No new transactions");
}

function undoButton(data: ImportResultViewData): string {
  if (!(data.added > 0 && data.importBatchId)) return "";
  return ` <button type="button" class="btn btn-secondary" data-action="import-undo" data-testid="import-undo"
      data-import-batch-id="${Number(data.importBatchId)}">Undo</button>`;
}

// Opens To sort over the imported days, where the rows get their categories (#769, #2480).
function needsCategoryLink(count: number, data: ImportResultViewData, standalone: boolean): string {
  const words = `${count} ${count === 1 ? "needs" : "need"} a category`;
  return appLink(escapeHtml(toSortUrl(data)), words, "uncategorized-merchants-link", standalone, "");
}

/** "6 added to Rewards Card · 3 need a category · Needs review · Undo" (#2473) */
function resultNotice(data: ImportResultViewData): string {
  const standalone = data.standalone === true;
  const uncategorized = data.uncategorized ?? 0;
  const parts = [`<span data-testid="import-added">${addedWords(data)}</span>`];
  if (uncategorized > 0) parts.push(needsCategoryLink(uncategorized, data, standalone));
  if (data.added > 0) parts.push(appLink(NEEDS_REVIEW_URL, "Needs review", "import-needs-review", standalone, ""));
  return `<div class="alert alert-success import-notice" role="status" data-testid="import-result-notice">
      <span>${parts.join(" · ")}</span>${undoButton(data)}
    </div>`;
}

function detailLines(data: ImportResultViewData): string[] {
  const lines: string[] = [];
  const categorized = data.categorizedByRules ?? 0;
  if (categorized > 0) lines.push(`${categorized} filed by your category rules.`);
  const filedByDefault = accountDefaultLine(data.filedByAccountDefault ?? 0);
  if (filedByDefault) lines.push(filedByDefault);
  const assigned = data.assigned ?? 0;
  if (assigned > 0) {
    lines.push(`${plural(assigned, "existing transaction", "existing transactions")} without an account ${assigned === 1 ? "was" : "were"} given this file's account instead of added again.`);
  }
  return lines;
}

/** Rows an account's default category filed (#2686); empty when none */
export function accountDefaultLine(count: number): string {
  if (count <= 0) return "";
  return `${count} filed under ${count === 1 ? "its" : "their"} account's default category.`;
}

export function unreadableRowsLine(count: number): string {
  return `${plural(count, "row", "rows")} couldn't be read and ${count === 1 ? "was" : "were"} skipped.`;
}

// The Import window lacks the app's scripts, so the main window must show these pages (#509).
export function appLink(url: string, label: string, testId: string, standalone: boolean, className = "btn btn-secondary"): string {
  const classAttr = className ? `class="${className}" ` : "";
  if (standalone) {
    // The href is the fallback when there is no desktop bridge (browser or server mode).
    return `<a ${classAttr}href="${url}" data-action="show-in-main-window" data-path="${url}" data-testid="${testId}">${label}</a>`;
  }
  return `<a ${classAttr}href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="${testId}">${label}</a>`;
}

/** Where an `appLink` hand-off reports failure; the controller unhides it. Only the Import window hands off. */
export function handoffErrorAlert(standalone: boolean): string {
  if (!standalone) return "";
  return `<p class="alert alert-error" role="alert" hidden data-testid="import-handoff-error" style="margin-top: 0.75rem;">Couldn't open that in the main window. Switch to the main window and open it from the menu.</p>`;
}

/** The days a set of imports spans, for linking to what they added (#756). */
export function importedSpan(
  items: { importedFrom?: string; importedTo?: string }[],
): { importedFrom: string; importedTo: string } | null {
  const from = items.map((i) => i.importedFrom).filter((d): d is string => !!d).sort();
  const to = items.map((i) => i.importedTo).filter((d): d is string => !!d).sort();
  return from.length > 0 && to.length > 0
    ? { importedFrom: from[0], importedTo: to[to.length - 1] }
    : null;
}

// One line for rows a rule didn't file, linking to To sort over the imported days (#769, #2480); empty when none.
export function repeatMerchantsLine(
  count: number,
  span: { importedFrom?: string; importedTo?: string },
  standalone: boolean,
): string {
  if (count <= 0) return "";
  return `${uncategorizedSentence(count)}. ${appLink(
    escapeHtml(toSortUrl(span)),
    MERCHANTS_LINK_LABEL,
    "uncategorized-merchants-link",
    standalone,
    "",
  )}`;
}

/** Where to go from any import end state: another import, the weekly check-in, or the transactions (#338). */
export function generateImportNextSteps(standalone: boolean): string {
  return `
      <div class="import-result-actions" style="display: flex; gap: 0.75rem; flex-wrap: wrap; margin-top: 1rem;">
        <button type="button" class="btn btn-primary" data-action="import-another" data-testid="import-another">Import another file</button>
        ${appLink("/days", "Reconcile in weekly check-in", "import-result-checkin", standalone)}
        ${appLink("/api/transactions", "See all transactions", "import-result-transactions", standalone)}
      </div>
      ${handoffErrorAlert(standalone)}`;
}

function transactionsLink(data: ImportResultViewData): string {
  if (!data.importedFrom || !data.importedTo || data.added <= 0) return "";
  const url = escapeHtml(`/api/transactions?dateFrom=${encodeURIComponent(data.importedFrom)}&dateTo=${encodeURIComponent(data.importedTo)}`);
  return appLink(url, "See them in Transactions", "import-result-transactions", data.standalone === true);
}

export function generateImportResult(data: ImportResultViewData): string {
  const notes = (data.notes ?? []).map((note) => `<p class="import-result-line" data-testid="import-result-note">${escapeHtml(note)}</p>`).join("");
  const lines = detailLines(data).map((line) => `<p class="import-result-line">${line}</p>`).join("") + notes;
  return `
    <div class="import-result" data-testid="import-result">
      ${resultNotice(data)}
      ${lines}
      ${recurringLine(data.recurringCount ?? 0, data.standalone === true)}
      <div class="import-step-actions import-result-actions">
        <button type="button" class="btn btn-secondary" data-action="import-another" data-testid="import-another">Import another file</button>
        ${transactionsLink(data)}
      </div>
    </div>`;
}

export function generateImportError(message: string, details: string[] = []): string {
  const list = details.length
    ? `<ul style="margin: 0.5rem 0 0; padding-left: 1.5rem;">${details.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>`
    : "";
  return `<div class="alert alert-error" role="alert" data-testid="import-error">${escapeHtml(message)}${list}
    <div style="margin-top: 0.5rem;">
      <button type="button" class="btn btn-secondary" data-action="import-another" data-testid="import-start-over">Start over</button>
    </div>
  </div>`;
}
