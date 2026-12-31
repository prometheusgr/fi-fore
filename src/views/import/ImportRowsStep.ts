import { escapeHtml, formatMoney, getAmountClass, plural } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { isUncategorized } from "../../utils/CategoryClassificationUtils";
import {
  BLANK_ACCOUNTS_ASSIGN,
  BLANK_ACCOUNTS_KEEP,
  ImportPreviewSummary,
  PreviewRowStatus,
  PreviewTransaction,
  previewRowStatus,
} from "../../models/Transaction";
import { chip, renderRow } from "../components/TransactionRow";
import { getTransactionRowStyles } from "../components/TransactionRow";
import { getTransactionsPageRowStyles } from "../components/TransactionsPageRow";
import { generateImportNextSteps } from "../ImportResultView";
import {
  ImportFlow,
  ImportStep,
  flowVals,
  renderBackButton,
  renderCancelButton,
  renderChangeAccountButton,
  renderFileTag,
  renderImportStep,
} from "./ImportSteps";

// Past this many rows a group is counted, not drawn, so a file of years of history still opens quickly.
export const IMPORT_CHECK_ROWS_PER_GROUP = 50;

export type CheckGroup = "new" | "assign" | "duplicate" | "invalid";

const GROUP_ORDER: CheckGroup[] = ["new", "assign", "duplicate", "invalid"];

const GROUP_TITLES: Record<CheckGroup, string> = {
  new: "New",
  assign: "Already here without an account",
  duplicate: "Already here",
  invalid: "Can't read",
};

/** The Rows step: the file's rows on the shared Transactions row, by what importing does with them */
export interface ImportCheckData {
  flow: ImportFlow;
  answered: ImportStep[];
  summary: ImportPreviewSummary;
  transactions: PreviewTransaction[];
  /** The mapped copy the Import button imports. */
  sessionId: string;
  accountIds: number[];
  /** "Transaction Date (MM/DD/YYYY) · Description · Amount, saved for Rewards Card" */
  columnsLine: string;
  /** Rendered in the separate Import window, which hands next steps to the main window (#338). */
  standalone?: boolean;
  /** Opened from Add older history for this account, by name (#1148). */
  historyAccount?: string;
}

interface CheckRow {
  t: PreviewTransaction;
  status: PreviewRowStatus;
  needsCategory: boolean;
}

function checkRows(transactions: PreviewTransaction[]): CheckRow[] {
  return transactions.map((t) => {
    const status = previewRowStatus(t);
    return { t, status, needsCategory: status === "new" && isUncategorized(t.category) };
  });
}

/** Who the new rows are for: the one account's name, else how many accounts */
function destination(summary: ImportPreviewSummary): string {
  if (summary.accounts.length === 1) return summary.accounts[0];
  return summary.accounts.length > 1 ? `${summary.accounts.length} accounts` : "";
}

// "Dec 12–14", "Nov 28 – Dec 3", or one day.
function daySpan(rows: CheckRow[]): string {
  const days = rows.filter((r) => r.status === "new" && r.t.date).map((r) => r.t.date).sort();
  if (days.length === 0) return "";
  const [from, to] = [days[0], days[days.length - 1]];
  if (from === to) return formatShortDate(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${formatShortDate(from)}–${Number(to.slice(8, 10))}`;
  return `${formatShortDate(from)} – ${formatShortDate(to)}`;
}

function checkHeading(summary: ImportPreviewSummary, rows: CheckRow[]): string {
  const where = destination(summary);
  if (summary.newCount > 0) {
    const span = daySpan(rows);
    const into = where ? (summary.accounts.length > 1 ? ` across ${where}` : ` for ${where}`) : "";
    return `${summary.newCount} new${into}${span ? `, ${span}` : ""}`;
  }
  if (summary.assignCount > 0) return `${plural(summary.assignCount, "row", "rows")} already here without an account`;
  return summary.duplicateCount > 0 ? "Nothing new in this file" : "Nothing to import";
}

function leftOutSentence(summary: ImportPreviewSummary): string {
  const parts: string[] = [];
  if (summary.duplicateCount > 0) {
    parts.push(summary.duplicateCount === 1 ? "1 is already here" : `${summary.duplicateCount} are already here`);
  }
  if (summary.invalidCount > 0) {
    parts.push(`${plural(summary.invalidCount, "row", "rows")} can't be read`);
  }
  if (parts.length === 0) return "";
  const single = parts.length === 1 && (summary.duplicateCount || summary.invalidCount) === 1;
  const tail = parts.length > 1 ? "both are left out" : single ? "it's left out" : "they're left out";
  return `${parts.join(" and ")}; ${tail}.`;
}

// History stays out of Needs review, so with history in the file the sentence names no destination.
function needsCategorySentence(count: number, withHistory: boolean): string {
  if (count <= 0) return "";
  const words = count === 1 ? "1 new one needs a category" : `${count} new ones need a category`;
  if (withHistory) return `${words}.`;
  return `${words}; ${count === 1 ? "it goes" : "they go"} to Needs review.`;
}

/** What importing does with the rest of the file, in one or two sentences */
export function describeCheck(summary: ImportPreviewSummary): string {
  const sentences = [leftOutSentence(summary), needsCategorySentence(summary.needsCategoryCount, summary.historyCount > 0)];
  if (summary.historyCount > 0) {
    sentences.push(`${plural(summary.historyCount, "is history", "are history")}, older than what's stored; kept out of Needs review.`);
  }
  return sentences.filter(Boolean).join(" ");
}

type Tone = "good" | "info" | "attention" | "neutral";

function rowTag(row: CheckRow): { words: string; tone: Tone } {
  switch (row.status) {
    case "duplicate":
      return { words: "Already here", tone: "neutral" };
    case "invalid":
      return { words: "Can't read", tone: "attention" };
    case "assign":
      return { words: "Gets this account", tone: "info" };
    default:
      if (row.needsCategory) return { words: "Needs a category", tone: "attention" };
      return row.t.history ? { words: "History", tone: "info" } : { words: "New", tone: "good" };
  }
}

// Names the stored row, since a bank's file may spell it differently (#2451).
function storedMatchNote(t: PreviewTransaction): string {
  const heldBy = t.issues.find((i) => i.column === "database_duplicate")?.value;
  return heldBy ? `Already here as ${heldBy}` : "Already here";
}

function unreadableNote(t: PreviewTransaction): string {
  return t.issues
    .filter((i) => i.type === "error" && i.column !== "database_duplicate")
    .map((i) => i.message)
    .join(", ");
}

function categoryNote(row: CheckRow): string {
  const { t, status } = row;
  const muted = (words: string) => `<span class="txn-row-value is-unset">${escapeHtml(words)}</span>`;
  if (status === "duplicate") return chip("category", "Note", muted(storedMatchNote(t)), "tag");
  if (status === "invalid") return chip("category", "Note", muted(unreadableNote(t)), "tag");
  if (row.needsCategory) return chip("category", "Category", muted("No category"), "tag");
  const byRule = t.category_source === "rule" ? ` <span class="txn-row-was">by your rule</span>` : "";
  return chip("category", "Category", `<span class="txn-row-value">${escapeHtml(t.category)}</span>${byRule}`, "tag");
}

function rowFacts(row: CheckRow): string {
  const { t, status } = row;
  const when = status === "invalid" ? `Row ${t.row}` : t.date ? formatShortDate(t.date) : `Row ${t.row}`;
  return [
    chip("date", "Date", escapeHtml(when), "calendar"),
    t.account ? chip("account", "Account", escapeHtml(t.account), "bank") : "",
    categoryNote(row),
  ].join("");
}

const IMPORT_FORM_ID = "import-rows-form";
export const FOLDER_FORM_ID = "import-folder-form";

/** The form a check's rows answer to: the file's own Import, or the folder's, where each file's rows keep their own name (#2476) */
interface CheckForm {
  formId: string;
  anywayName: string;
  groupTag: "h3" | "h4";
}

const FILE_FORM: CheckForm = { formId: IMPORT_FORM_ID, anywayName: "importAnyway", groupTag: "h3" };

export function folderFileAnywayName(index: number): string {
  return `importAnyway_${index}`;
}

// A second real charge can look like the stored one, so the user can still let it in (#2487).
function importAnywayControl(row: CheckRow, form: CheckForm): string {
  if (row.status !== "duplicate") return "";
  return `<label class="import-anyway"><input type="checkbox" name="${form.anywayName}" value="${row.t.row}" form="${form.formId}" data-change-action="import-anyway" data-testid="import-anyway" /> Import anyway</label>`;
}

function renderCheckRow(row: CheckRow, form: CheckForm): string {
  const { t } = row;
  const tag = rowTag(row);
  const description = t.description || "(no description)";
  return renderRow({
    kind: "bank",
    idAttributes: `data-row-status="${row.status}" data-needs-category="${row.needsCategory}"`,
    options: { surface: "transactions", month: (t.date || "").slice(0, 7) },
    category: row.status === "new" ? t.category : "",
    desc: `<span class="txn-row-desc-text" title="${escapeHtml(description)}">${escapeHtml(description)}</span><span class="txn-row-tag is-${tag.tone}" data-testid="txn-row-status">${tag.words}</span>`,
    amount: t.amount != null ? `<span class="txn-row-amount ${getAmountClass(t.amount)}">${formatMoney(t.amount)}</span>` : `<span class="txn-row-amount"></span>`,
    facts: rowFacts(row),
    state: "",
    actions: importAnywayControl(row, form),
  });
}

function groupOf(row: CheckRow): CheckGroup {
  return row.status;
}

function renderGroup(group: CheckGroup, rows: CheckRow[], form: CheckForm): string {
  if (rows.length === 0) return "";
  const shown = rows.slice(0, IMPORT_CHECK_ROWS_PER_GROUP);
  const more = rows.length - shown.length;
  const leftOut = group === "duplicate" || group === "invalid" ? ` <span class="import-rows-note">· left out</span>` : "";
  const moreLine = more > 0 ? `<p class="import-rows-more" data-testid="import-rows-more">…and ${more} more</p>` : "";
  return `<div class="import-rows-group" data-group="${group}" data-testid="import-rows-${group}">
      <${form.groupTag} class="import-rows-heading">${GROUP_TITLES[group]} <span class="import-rows-count">${rows.length}</span>${leftOut}</${form.groupTag}>
      <ul class="txn-row-list import-rows-list">${shown.map((row) => renderCheckRow(row, form)).join("")}</ul>
      ${moreLine}
    </div>`;
}

export type ShowFilter = "all" | "new" | "needs-category" | "duplicate" | "invalid";

function showChip(value: ShowFilter, label: string, count: number): string {
  return `<button type="button" class="btn btn-secondary btn-sm segment" data-action="import-show" data-show="${value}"
      data-testid="import-show-${value}" aria-pressed="${value === "all"}">${label} <span class="segment-count">${count}</span></button>`;
}

function renderShowChips(rows: CheckRow[]): string {
  const count = (test: (r: CheckRow) => boolean) => rows.filter(test).length;
  const chips = [
    showChip("all", "All", rows.length),
    showChip("new", "New", count((r) => r.status === "new")),
    showChip("needs-category", "Needs a category", count((r) => r.needsCategory)),
    showChip("duplicate", "Already here", count((r) => r.status === "duplicate")),
    showChip("invalid", "Can't read", count((r) => r.status === "invalid")),
  ];
  return `<div class="segmented import-show" role="group" aria-label="Show" data-testid="import-show">${chips.join("")}</div>`;
}

/** Rows already stored without an account get this import's account rather than a second copy (#424). */
function blankAccountNotice(summary: ImportPreviewSummary): string {
  if (summary.assignCount === 0) return "";
  const n = summary.assignCount;
  return `<div class="alert alert-info" data-testid="blank-account-notice">
    ${plural(n, "transaction in this file is", "transactions in this file are")} already stored without an account.
    Importing assigns ${n === 1 ? "it" : "them"} to this file’s account instead of adding ${n === 1 ? "it" : "them"} again.
  </div>`;
}

function importButtonLabel(summary: ImportPreviewSummary): string {
  return summary.newCount > 0 ? `Import ${summary.newCount}` : `Assign ${summary.assignCount}`;
}

function accountIdInputs(accountIds: number[]): string {
  return accountIds.map((id) => `<input type="hidden" name="accountId" value="${id}" />`).join("");
}

// Records the import check on the accounts, so freshness shows up to date even with nothing new.
function doneForm(data: ImportCheckData): string {
  if (data.accountIds.length === 0) return generateImportNextSteps(data.standalone === true);
  return `<form class="import-step-actions" hx-post="/api/bank-import/touch-imported" hx-target="closest .import-flow">
      ${accountIdInputs(data.accountIds)}
      <button type="submit" class="btn btn-primary" data-testid="import-done-btn">Done</button>
      ${renderBackButton(data.flow, "rows")}
    </form>`;
}

function importForm(data: ImportCheckData, hidden = false): string {
  const { summary } = data;
  const keepAsNew = summary.assignCount > 0
    ? `<button type="submit" class="btn btn-secondary" name="blankAccounts" value="${BLANK_ACCOUNTS_KEEP}" data-testid="import-as-new-btn">Import all ${summary.newCount + summary.assignCount} as new instead</button>`
    : "";
  return `<form id="${IMPORT_FORM_ID}" class="import-action"${hidden ? " hidden" : ""} hx-post="/api/bank-import/import" hx-target="find .import-error-slot" hx-swap="innerHTML">
      <div class="import-error-slot"></div>
      <input type="hidden" name="sessionId" value="${escapeHtml(data.sessionId)}" />
      ${accountIdInputs(data.accountIds)}
      <div class="import-step-actions">
        <button type="submit" class="btn btn-primary" name="blankAccounts" value="${BLANK_ACCOUNTS_ASSIGN}" data-new-count="${summary.newCount}" data-assign-count="${summary.assignCount}" data-testid="import-btn">${importButtonLabel(summary)}</button>
        ${keepAsNew}
        ${renderBackButton(data.flow, "rows")}
        ${renderCancelButton()}
      </div>
    </form>`;
}

// With nothing new, Done stays and the import form shows once a row is marked Import anyway.
function renderActions(data: ImportCheckData): string {
  const { summary } = data;
  if (summary.newCount > 0 || summary.assignCount > 0) return importForm(data);
  return summary.duplicateCount > 0 ? `${doneForm(data)}${importForm(data, true)}` : doneForm(data);
}

function historyNoRowsAlert(historyAccount: string | undefined, transactions: PreviewTransaction[]): string {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!historyAccount || transactions.some((t) => same(String(t.account ?? ""), historyAccount))) return "";
  return `<div class="alert alert-error" role="alert" data-testid="import-history-no-rows">
      That file has no rows for ${escapeHtml(historyAccount)}. Check the date range you downloaded.
    </div>`;
}

/** The one columns line and its Change, which opens the Columns step */
export function renderColumnsLine(columnsLine: string): string {
  return `<p class="import-columns-line" data-testid="mapping-summary">
      <span>Columns: ${escapeHtml(columnsLine)}</span>
      <button type="button" class="btn btn-secondary btn-sm" data-testid="change-mapping"
        hx-post="/api/bank-import/step" hx-vals='{"to":"columns"}' hx-target="closest .import-flow">Change</button>
    </p>`;
}

function nothingNewIn(summary: ImportPreviewSummary): boolean {
  return summary.newCount === 0 && summary.assignCount === 0;
}

/** The file tag, what importing does, and the columns line: the same for a file and for each file of a folder */
function checkIntro(data: Omit<ImportCheckData, "sessionId" | "accountIds">, rows: CheckRow[], heading: string): string {
  const where = destination(data.summary);
  const sentence = describeCheck(data.summary);
  return `
    ${renderFileTag(data.flow.filename, where ? `for ${where}` : "", where ? renderChangeAccountButton() : "")}
    ${historyNoRowsAlert(data.historyAccount, data.transactions)}
    ${heading}
    ${sentence ? `<p data-testid="import-preview-summary">${escapeHtml(sentence)}</p>` : ""}
    ${renderColumnsLine(data.columnsLine)}
    ${blankAccountNotice(data.summary)}`;
}

function checkRowsList(rows: CheckRow[], summary: ImportPreviewSummary, form: CheckForm): string {
  const groups = GROUP_ORDER.map((group) => renderGroup(group, rows.filter((r) => groupOf(r) === group), form)).join("");
  return `${rows.length > 0 && !nothingNewIn(summary) ? renderShowChips(rows) : ""}
    <div class="import-rows" data-testid="import-rows">${groups}</div>`;
}

export function renderImportCheck(data: ImportCheckData): string {
  const rows = checkRows(data.transactions);
  const nothingNew = nothingNewIn(data.summary);
  const heading = `<h2 data-testid="import-check-heading">${escapeHtml(checkHeading(data.summary, rows))}</h2>`;
  const body = `
    ${checkIntro(data, rows, heading)}
    ${renderActions(data)}
    ${checkRowsList(rows, data.summary, FILE_FORM)}
  `;
  return `<div class="import-preview${nothingNew ? " is-nothing-new" : ""}" data-testid="${nothingNew ? "import-nothing-new" : "import-check"}">${renderImportStep("rows", data.answered, body, data.flow)}</div>`;
}

/** One file's check inside a folder's Rows step: its own rows and Change, the folder's Import (#2476) */
export function renderFolderFileCheck(data: Omit<ImportCheckData, "sessionId" | "accountIds">): string {
  const rows = checkRows(data.transactions);
  const index = data.flow.folder?.index ?? 0;
  const heading = `<h3 class="import-folder-file-heading" data-testid="import-file-check-heading">${escapeHtml(checkHeading(data.summary, rows))}</h3>`;
  const form: CheckForm = { formId: FOLDER_FORM_ID, anywayName: folderFileAnywayName(index), groupTag: "h4" };
  return `<section class="import-preview import-folder-file" data-testid="import-folder-file" aria-label="${escapeHtml(data.flow.filename)}" ${flowVals(data.flow)}>
      ${checkIntro(data, rows, heading)}
      ${checkRowsList(rows, data.summary, form)}
    </section>`;
}

export function getImportCheckStyles(): string {
  return `
    ${getTransactionRowStyles()}
    ${getTransactionsPageRowStyles()}
    .import-columns-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); color: var(--text-muted); font-size: var(--text-sm); }
    .import-columns-line .btn { align-self: center; }
    .segmented.import-show { gap: var(--space-1); }
    .segmented.import-show .segment { border-radius: 999px; }
    .import-show .segment-count { font-weight: 400; color: inherit; }
    .import-folder-file { display: flex; flex-direction: column; gap: var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--border); }
    .import-folder-file .import-folder-file-heading { margin: 0; font-size: var(--text-base); }
    .import-rows { display: flex; flex-direction: column; gap: var(--space-3); }
    .import-rows-heading {
      display: flex;
      align-items: baseline;
      gap: var(--space-2);
      margin: 0;
      padding: var(--space-2) var(--space-3);
      background: var(--surface-sunken);
      border-radius: 6px;
      font-size: var(--text-sm);
    }
    .import-rows-count, .import-rows-note { font-weight: 400; color: var(--text-muted); }
    .import-anyway { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); color: var(--text-muted); cursor: pointer; }
    .import-rows-list { margin: 0; padding: 0; list-style: none; }
    .import-rows-more { color: var(--text-muted); font-size: var(--text-sm); padding: var(--space-1) var(--space-3); }
    @media (max-width: 767.98px) {
      .import-show .segment, .import-columns-line .btn, .import-anyway { min-height: 44px; }
    }
  `;
}
