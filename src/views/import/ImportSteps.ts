import { escapeHtml, jsonAttr } from "../BaseView";
import { renderRowIcon } from "../components/RowIcons";

/** Import as four short steps (#2473): File → Accounts → Columns → Rows */
export type ImportStep = "file" | "accounts" | "columns" | "rows";

export const IMPORT_STEPS: ImportStep[] = ["file", "accounts", "columns", "rows"];

const STEP_LABELS: Record<ImportStep, string> = {
  file: "File",
  accounts: "Accounts",
  columns: "Columns",
  rows: "Rows",
};

export function parseImportStep(value: unknown): ImportStep | undefined {
  return IMPORT_STEPS.find((step) => step === value);
}

/** The file a flow is on and what it knows so far; it rides along as hx-vals so Back never loses the file. */
export interface ImportFlow {
  sessionId: string;
  filename: string;
  accountId?: number;
  historyAccountId?: number;
  /** Steps shown so far, in order; Back returns to the one before the current. */
  asked: ImportStep[];
  /** A file of a scanned folder: which one of how many (#2476). */
  folder?: FolderPlace;
}

export interface FolderPlace {
  id: string;
  index: number;
  count: number;
}

/** The flow's values, under names no step form uses, so a form's own accountId never collides. */
export function flowVals(flow: ImportFlow): string {
  const vals: Record<string, string> = {
    flowSession: flow.sessionId,
    flowFile: flow.filename,
    flowAsked: flow.asked.join(","),
  };
  if (flow.accountId) vals.flowAccount = String(flow.accountId);
  if (flow.historyAccountId) vals.flowHistory = String(flow.historyAccountId);
  if (flow.folder) Object.assign(vals, folderVals(flow.folder));
  return `hx-vals='${jsonAttr(vals)}'`;
}

/** A folder file's place, under names no step form uses */
export function folderVals(place: FolderPlace): Record<string, string> {
  return { flowFolder: place.id, flowFolderIndex: String(place.index), flowFolderCount: String(place.count) };
}

/** Where Back goes from the current step: the last step shown before it */
export function previousStep(flow: ImportFlow, current: ImportStep): ImportStep {
  const before = flow.asked.filter((step) => IMPORT_STEPS.indexOf(step) < IMPORT_STEPS.indexOf(current));
  return before[before.length - 1] ?? "file";
}

/** The flow with the current step recorded as shown, and anything shown after it dropped */
export function askedThrough(flow: ImportFlow, current: ImportStep): ImportFlow {
  const kept = flow.asked.filter((step) => IMPORT_STEPS.indexOf(step) < IMPORT_STEPS.indexOf(current));
  return { ...flow, asked: [...kept, current] };
}

function stepItem(step: ImportStep, current: ImportStep, answered: ImportStep[]): string {
  const index = IMPORT_STEPS.indexOf(step) + 1;
  if (step === current) {
    return `<li class="import-steps-item is-current" aria-current="step" data-step="${step}"><span class="import-steps-mark" aria-hidden="true">${index}</span>${STEP_LABELS[step]}</li>`;
  }
  if (answered.includes(step)) {
    return `<li class="import-steps-item is-done" data-step="${step}"><span class="import-steps-mark" aria-hidden="true">${renderRowIcon("check")}</span>${STEP_LABELS[step]}<span class="sr-only">, done</span></li>`;
  }
  return `<li class="import-steps-item" data-step="${step}"><span class="import-steps-mark" aria-hidden="true">${index}</span>${STEP_LABELS[step]}</li>`;
}

/** The step bar: every step at 768 px and up, "2 of 4 · Accounts" below */
export function renderImportStepBar(current: ImportStep, answered: ImportStep[] = []): string {
  const index = IMPORT_STEPS.indexOf(current) + 1;
  return `<nav class="import-steps" aria-label="Import steps" data-testid="import-steps" data-current-step="${current}">
      <ol class="import-steps-list">${IMPORT_STEPS.map((step) => stepItem(step, current, answered)).join("")}</ol>
      <p class="import-steps-short" data-testid="import-steps-short">${index} of ${IMPORT_STEPS.length} · ${STEP_LABELS[current]}</p>
    </nav>`;
}

/** One step: the bar, then the step's card; the flow's values reach every request inside it */
export function renderImportStep(
  current: ImportStep,
  answered: ImportStep[],
  body: string,
  flow?: ImportFlow,
): string {
  const vals = flow ? ` ${flowVals(flow)}` : "";
  return `${renderImportStepBar(current, answered)}
    <section class="card import-step" data-testid="import-step-${current}" aria-label="Step ${IMPORT_STEPS.indexOf(current) + 1}: ${STEP_LABELS[current]}"${vals}>
      ${flow?.folder ? renderFolderPlace(flow.folder) : ""}
      ${body}
    </section>`;
}

/** "File 2 of 5 in the folder" and the way to leave this one out (#2476) */
function renderFolderPlace(place: FolderPlace): string {
  return `<p class="import-folder-place">
      <span data-testid="import-folder-position">File ${place.index + 1} of ${place.count}</span>
      <button type="button" class="btn btn-secondary btn-sm" data-testid="import-folder-skip"
        hx-post="/api/bank-import/batch-folder/skip" hx-target="closest .import-flow">Skip this file</button>
    </p>`;
}

/** The file's name as a tag, with where its rows go and an optional action after it */
export function renderFileTag(filename: string, destination = "", action = ""): string {
  const name = filename.trim() || "Your file";
  const where = destination ? ` <span class="import-file-for">${escapeHtml(destination)}</span>` : "";
  return `<p class="import-file-line"><span class="import-file-tag" data-testid="import-file-name">${renderRowIcon("taxes")}${escapeHtml(name)}</span>${where}${action}</p>`;
}

/** Cancel: back to an empty step 1 */
export function renderCancelButton(): string {
  return `<button type="button" class="btn btn-secondary" data-action="import-another" data-testid="import-cancel">Cancel</button>`;
}

/** Change on Rows: back to the Accounts step, even when fi-fore answered it */
export function renderChangeAccountButton(): string {
  return `<button type="button" class="btn btn-secondary btn-sm" data-testid="change-account"
      hx-post="/api/bank-import/step" hx-vals='{"to":"accounts"}' hx-target="closest .import-flow">Change</button>`;
}

/** Back to the last step shown, keeping the file */
export function renderBackButton(flow: ImportFlow, current: ImportStep): string {
  const to = previousStep(flow, current);
  return `<button type="button" class="btn btn-secondary" data-testid="import-step-back"
      hx-post="/api/bank-import/step" hx-vals='${jsonAttr({ to })}' hx-target="closest .import-flow">Back</button>`;
}

export function getImportStepStyles(): string {
  return `
    .import-flow { display: flex; flex-direction: column; gap: var(--space-3); }
    .import-notice { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); margin: 0; }
    .import-notice a { color: inherit; font-weight: 600; }
    .import-result-line { margin: var(--space-2) 0 0; }
    .import-steps-list {
      display: flex;
      margin: 0;
      padding: 0;
      list-style: none;
      background: var(--surface);
      box-shadow: var(--card-shadow);
      border-radius: var(--card-radius);
      overflow: hidden;
    }
    .import-steps-item {
      flex: 1;
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-3);
      color: var(--text-muted);
      font-size: var(--text-sm);
    }
    .import-steps-item + .import-steps-item { border-left: 1px solid var(--border); }
    .import-steps-mark {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--surface-sunken);
      color: var(--text);
      font-weight: 700;
      font-size: var(--text-xs);
    }
    .import-steps-mark .txn-row-svg { width: 14px; height: 14px; }
    .import-steps-item.is-done { color: var(--text); }
    .import-steps-item.is-done .import-steps-mark { background: var(--good-tint); color: var(--good); }
    .import-steps-item.is-current { background: var(--accent-tint); color: var(--text); font-weight: 700; }
    .import-steps-item.is-current .import-steps-mark { background: var(--accent); color: var(--text-on-color); }
    .import-steps-short { display: none; margin: 0; font-weight: 700; color: var(--text); }
    .import-step { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
    .import-step[tabindex="-1"]:focus { outline: none; }
    .import-step h2 { margin: 0; font-size: var(--text-lg); }
    .import-step p { margin: 0; }
    .import-step-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .import-folder-place { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); color: var(--text-muted); font-size: var(--text-sm); font-weight: 600; }
    .import-file-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); color: var(--text-muted); font-size: var(--text-sm); }
    .import-file-tag {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      padding: 0 var(--space-2);
      border-radius: 999px;
      background: var(--info-tint);
      color: var(--info);
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    @media (max-width: 767.98px) {
      .import-steps-list { display: none; }
      .import-steps-short { display: block; }
      .import-step { padding: var(--space-3); }
      .import-step-actions .btn, .import-folder-place .btn, .import-file-line .btn { min-height: 44px; }
    }
  `;
}
