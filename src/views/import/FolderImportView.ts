import { escapeHtml, jsonAttr, plural } from "../BaseView";
import type { ImportRoute } from "../../models/AccountUpdate";
import type { PendingImportAccounts } from "../../models/AccountMatch";
import type { ImportPreviewSummary, PreviewTransaction } from "../../models/Transaction";
import { renderRowIcon } from "../components/RowIcons";
import { describeCheck, FOLDER_FORM_ID, renderFolderFileCheck } from "./ImportRowsStep";
import { type ImportFlow, type ImportStep, renderCancelButton, renderImportStepBar } from "./ImportSteps";

/** A file's Rows check, kept until the folder's Import (#2476) */
export interface FolderFileCheck {
  flow: ImportFlow;
  answered: ImportStep[];
  summary: ImportPreviewSummary;
  transactions: PreviewTransaction[];
  columnsLine: string;
  accountIds: number[];
  /** The mapped copy Import imports. */
  standardCsv: string;
  route: ImportRoute | null;
  pending?: PendingImportAccounts;
}

export interface FolderFile {
  filename: string;
  /** Null when the file couldn't be opened. */
  content: string | null;
  state: "waiting" | "checked" | "skipped";
  check?: FolderFileCheck;
}

/** A scanned folder while its files go through the steps */
export interface FolderImport {
  folderPath: string;
  files: FolderFile[];
}

export interface FolderCheckData {
  folderId: string;
  folderName: string;
  files: FolderFile[];
}

const ANSWERED: ImportStep[] = ["file", "accounts", "columns"];

function checksOf(files: FolderFile[]): FolderFileCheck[] {
  return files.flatMap((file) => (file.state === "checked" && file.check ? [file.check] : []));
}

/** The folder's counts as one check's, for its heading, sentence and Import button */
function folderSummary(checks: FolderFileCheck[]): ImportPreviewSummary {
  const total = (pick: (s: ImportPreviewSummary) => number) => checks.reduce((sum, c) => sum + pick(c.summary), 0);
  return {
    newCount: total((s) => s.newCount),
    duplicateCount: total((s) => s.duplicateCount),
    invalidCount: total((s) => s.invalidCount),
    assignCount: total((s) => s.assignCount),
    historyCount: total((s) => s.historyCount),
    needsCategoryCount: total((s) => s.needsCategoryCount),
    accounts: [...new Set(checks.flatMap((c) => c.summary.accounts))],
    newCategories: [...new Set(checks.flatMap((c) => c.summary.newCategories))],
  };
}

function folderHeading(summary: ImportPreviewSummary, fileCount: number): string {
  if (fileCount === 0) return "Nothing to import";
  const files = plural(fileCount, "file", "files");
  if (summary.newCount > 0) return `${summary.newCount} new ${fileCount > 1 ? `across ${files}` : `in ${files}`}`;
  if (summary.assignCount > 0) return `${plural(summary.assignCount, "row", "rows")} already here without an account`;
  return fileCount > 1 ? "Nothing new in these files" : "Nothing new in this file";
}

function importLabel(summary: ImportPreviewSummary): string {
  if (summary.newCount > 0) return `Import ${summary.newCount}`;
  return summary.assignCount > 0 ? `Assign ${summary.assignCount}` : "Done";
}

// With nothing new, Done still records the check on the accounts and archives the files, as a single file's Done does.
function folderActions(summary: ImportPreviewSummary, fileCount: number): string {
  const submit = fileCount === 0
    ? ""
    : `<button type="submit" class="btn btn-primary" data-testid="import-folder-import" data-new-count="${summary.newCount}" data-assign-count="${summary.assignCount}" data-done-label="Done">${importLabel(summary)}</button>`;
  return `<form id="${FOLDER_FORM_ID}" class="import-step-actions" hx-post="/api/bank-import/batch-folder/import" hx-target="closest .import-flow">
      ${submit}
      ${renderCancelButton()}
    </form>`;
}

function skippedLine(files: FolderFile[]): string {
  const skipped = files.filter((file) => file.state === "skipped");
  if (skipped.length === 0) return "";
  const names = skipped.map((file) => `${escapeHtml(file.filename)}${file.content === null ? " (couldn't open it)" : ""}`).join(", ");
  return `<p class="import-folder-skipped" data-testid="import-folder-skipped">Skipped: ${names}. ${skipped.length === 1 ? "It stays" : "They stay"} in the folder.</p>`;
}

/** The folder's Rows step: one check per file, in a list, and one Import for them all */
export function renderFolderCheck(data: FolderCheckData): string {
  const checks = checksOf(data.files);
  const summary = folderSummary(checks);
  const sentence = describeCheck(summary);
  return `<div class="import-folder-check" data-testid="import-folder-check">
      ${renderImportStepBar("rows", ANSWERED)}
      <section class="card import-step" data-testid="import-step-rows" aria-label="Step 4: Rows" hx-vals='${jsonAttr({ flowFolder: data.folderId })}'>
        <p class="import-file-line"><span class="import-file-tag" data-testid="import-folder-name">${renderRowIcon("taxes")}${escapeHtml(data.folderName)}</span> ${plural(data.files.length, "file", "files")}</p>
        <h2 data-testid="import-check-heading">${escapeHtml(folderHeading(summary, checks.length))}</h2>
        ${sentence ? `<p data-testid="import-preview-summary">${escapeHtml(sentence)}</p>` : ""}
        ${skippedLine(data.files)}
        ${folderActions(summary, checks.length)}
        ${checks.map(renderFolderFileCheck).join("")}
      </section>
    </div>`;
}

/** What became of the folder's files, under the Undo notice */
export function folderResultLines(folderName: string, archived: string[], failed: string[]): string[] {
  const lines: string[] = [];
  if (archived.length > 0) lines.push(`Moved ${plural(archived.length, "file", "files")} to the archive folder in ${folderName}.`);
  for (const filename of failed) lines.push(`Couldn't import ${filename}. It stays in the folder.`);
  return lines;
}
