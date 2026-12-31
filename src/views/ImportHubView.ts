import { wrapWithNavigation, escapeHtml, createButton } from "./BaseView";
import { generateImportWindowPage } from "./NavigationView";
import { generateBankSetupLink, generateSetupStatus, getSetupStatusStyles } from "./BankBrowserView";
import { DownloadSetup } from "./helpers/BankBrowserHelpers";
import { appLink, handoffErrorAlert } from "./ImportResultView";
import { getMappingStyles } from "./CsvMappingView";
import { renderPurposeLine } from "./components/PurposeLine";
import { renderRowIcon } from "./components/RowIcons";
import { formatDateLocal, toLocalDateString } from "../utils/dateUtils";
import {
  generateLiveConnectionsContent,
  getLiveConnectionsStyles,
  LiveConnectionsState,
  openSimpleFinLinks,
} from "./LiveConnectionsView";
import { simpleFinExternalLink } from "./components/SimpleFinProblem";
import { SIMPLEFIN_PRICE } from "./components/AddAccount";
import { SIMPLEFIN_BRIDGE_URL } from "../adapters/SimpleFinReconnect";
import { getImportStepStyles, renderImportStepBar } from "./import/ImportSteps";
import { getImportCheckStyles } from "./import/ImportRowsStep";
import { PLAN_IMPORT_URL } from "./PlanImportView";

export type ImportOption = "sync" | "download" | "csv";

export const IMPORT_OPTIONS: ImportOption[] = ["sync", "download", "csv"];

export function parseImportOption(value: unknown): ImportOption | undefined {
  return IMPORT_OPTIONS.find((option) => option === value);
}

export interface ImportHubViewData {
  accounts: Array<{ id: number; name: string; account_type: string; closed_on?: string | null }>;
  /** Which option is open; csv and none are both the file steps (#2473). */
  option?: ImportOption;
  standalone?: boolean;
  /** An htmx swap into the Import window, which already has its shell. */
  windowSwap?: boolean;
  /** The server, not the user's own machine: no folder of files, no bank browser. */
  serverMode?: boolean;
  /** How far Download setup has got; absent means nothing is set up (#978). */
  downloadSetup?: DownloadSetup;
  /** SimpleFIN's connection, shown as one of the ways in on step 1. */
  simpleFin?: SimpleFinState;
  batchImportFolder?: string;
  /** Opened from Add older history: the account and its earliest stored day (#1113). */
  history?: { accountId: number; earliest: string };
  /** Opened from Home's Import for one account: that account answers step 2 (#1292). */
  selectedAccountId?: number;
}

export const IMPORT_HUB_URL = "/api/import";

/** True for a hub page in the standalone window; the in-app hub page belongs to the main window. */
export function isImportWindowUrl(url: string): boolean {
  try {
    const { pathname, searchParams } = new URL(url);
    return pathname === IMPORT_HUB_URL && searchParams.get("standalone") === "true";
  } catch {
    return false;
  }
}

/** The page the Import window is asked to open: a hub page of its own, else the hub */
export function importWindowRequestPath(requested: unknown): string {
  const fallback = importHubUrl(true);
  if (typeof requested !== "string" || !requested.startsWith("/")) return fallback;
  return isImportWindowUrl(`http://localhost${requested}`) ? requested : fallback;
}

export function importHubUrl(standalone: boolean): string {
  return standalone ? `${IMPORT_HUB_URL}?standalone=true` : IMPORT_HUB_URL;
}

/** An option's URL. Options are pages of the hub, so the window flag travels with them. */
export function importOptionUrl(option: ImportOption, standalone: boolean): string {
  const separator = standalone ? "&" : "?";
  return `${importHubUrl(standalone)}${separator}option=${option}`;
}

const WINDOW_TITLE = "Import";

/** Import: step 1 of File → Accounts → Columns → Rows, or SimpleFIN's connect form */
export function generateImportHubView(data: ImportHubViewData): string {
  const standalone = data.standalone === true;
  const simpleFin = data.simpleFin ?? { connected: false, connections: [] };
  const content =
    data.option === "sync" && !simpleFin.connected
      ? `<style>${getLiveConnectionsStyles()}${getImportPageStyles()}</style>${generateSyncOptionPage(standalone, simpleFin)}`
      : generateImportPage(data, simpleFin);
  if (standalone) return generateImportWindowPage(WINDOW_TITLE, content, data.windowSwap === true);
  return wrapWithNavigation("Import", content, "import");
}

// Sync leads once SimpleFIN brings an account; the very first visit offers every way in alike (#2475).
function fileLeads(data: ImportHubViewData, simpleFin: SimpleFinState): boolean {
  if (simpleFin.sample) return true;
  if (simpleFin.connected) return openSimpleFinLinks(simpleFin.connections).length === 0;
  return data.accounts.length > 0;
}

function generateImportPage(data: ImportHubViewData, simpleFin: SimpleFinState): string {
  const standalone = data.standalone === true;
  const firstRun = data.accounts.length === 0;
  return `
    <style>
      ${getImportPageStyles()}
      ${getImportStepStyles()}
      ${getImportCheckStyles()}
      ${getMappingStyles()}
      ${getSetupStatusStyles()}
      ${getLiveConnectionsStyles()}
    </style>
    ${firstRun ? renderPurposeLine("import") : ""}
    <div id="import-flow" class="import-flow" data-testid="import-flow" data-start-url="${escapeHtml(importHubUrl(standalone))}">
      ${renderImportStepBar("file")}
      <section class="card import-step" data-testid="import-step-file" aria-label="Step 1: File">
        ${generateDropZone(data, fileLeads(data, simpleFin))}
        <ul class="import-ways" aria-label="Other ways in">
          ${generateSimpleFinWay(simpleFin, standalone)}
          ${generateBankSiteWay(data)}
        </ul>
        ${generateMoreWays(data)}
      </section>
    </div>
    ${handoffErrorAlert(standalone)}
    <script src="/import-controller.js"></script>
    ${simpleFin.connected ? `<script src="/live-connections-controller.js"></script>` : ""}
  `;
}

function generateHistoryHint(history: ImportHubViewData["history"]): string {
  if (!history) return "";
  const [y, m, d] = history.earliest.split("-").map(Number);
  const dayBefore = toLocalDateString(new Date(y, m - 1, d - 1));
  return `<p class="form-hint import-history-hint" data-testid="import-history-hint">Download from your bank from any date up to ${escapeHtml(formatDateLocal(dayBefore))}. Overlap is skipped.</p>`;
}

function hiddenInput(name: string, value: number | undefined): string {
  return value ? `<input type="hidden" name="${name}" value="${value}" />` : "";
}

/** Choosing a file sends it; detection runs on choose, so there is no Detect button */
function generateDropZone(data: ImportHubViewData, leads: boolean): string {
  const action = data.standalone ? "/api/bank-import/detect-mapping?standalone=true" : "/api/bank-import/detect-mapping";
  const accountId = data.history?.accountId ?? data.selectedAccountId;
  return `
    ${generateHistoryHint(data.history)}
    <form id="bank-import-form" class="import-drop" data-testid="import-drop"
      hx-post="${action}" hx-encoding="multipart/form-data" hx-trigger="change"
      hx-target="closest .import-flow" hx-indicator="#upload-spinner">
      ${hiddenInput("historyAccountId", data.history?.accountId)}
      ${hiddenInput("accountId", accountId)}
      <span class="import-drop-icon" aria-hidden="true">${renderRowIcon("taxes")}</span>
      <span class="import-drop-title">Drop a bank file here</span>
      <label class="btn ${leads ? "btn-primary" : "btn-secondary"} import-file-button" for="csv-file">Choose file</label>
      <input type="file" name="file" id="csv-file" class="import-file-input" accept=".csv,text/csv"
        data-testid="csv-file-input" aria-label="Choose a CSV file from your bank" />
      <span class="import-drop-hint">CSV, as your bank or Empower exports it</span>
      <span id="upload-spinner" class="htmx-indicator import-drop-hint" role="status">Reading the file…</span>
    </form>`;
}

export type SimpleFinState = Pick<LiveConnectionsState, "connected" | "connections" | "usage" | "unlinkedCount" | "sample">;

function wayRow(testId: string, title: string, description: string, action: string, extra = ""): string {
  return `<li class="import-way" data-testid="${testId}">
      <div class="import-way-text">
        <h3>${escapeHtml(title)}</h3>
        <p class="import-way-description">${description}</p>
        ${extra}
      </div>
      ${action ? `<div class="import-way-action">${action}</div>` : ""}
    </li>`;
}

function optionLink(option: ImportOption, label: string, standalone: boolean): string {
  const url = importOptionUrl(option, standalone);
  return `<a class="btn btn-secondary" href="${url}" data-testid="import-option-${option}-action"
             hx-get="${url}" hx-target="#main" hx-push-url="true">${escapeHtml(label)}</a>`;
}

// Once connected, SimpleFIN's own panel (Sync now, its problems) is this way in.
function generateSimpleFinWay(simpleFin: SimpleFinState, standalone: boolean): string {
  if (simpleFin.connected) {
    const state: LiveConnectionsState = { ...simpleFin, surface: "import", standalone };
    return `<li class="import-way is-panel" data-testid="import-way-simplefin">
        <div class="import-sync" data-controller="live-connections" data-testid="import-hub-connected" hx-vals='{"surface": "import"}'>
          <div id="live-connections-content" hx-history="false" data-error-target="#simplefin-error">
            ${generateLiveConnectionsContent(state)}
          </div>
        </div>
      </li>`;
  }
  return wayRow(
    "import-way-simplefin",
    "SimpleFIN",
    `A paid service, ${SIMPLEFIN_PRICE}, that syncs most US banks for you. ${simpleFinExternalLink(SIMPLEFIN_BRIDGE_URL, "Get a setup token at SimpleFIN Bridge", "import-simplefin-token-link")}.`,
    optionLink("sync", "Connect SimpleFIN", standalone),
  );
}

/** Only the desktop app (#874) can show the bank browser; a server's page says so, not a dead button (#736). */
function generateBankSiteWay(data: ImportHubViewData): string {
  const title = "Download from a bank's site";
  const standalone = data.standalone === true;
  if (data.serverMode) {
    return wayRow("import-way-download", title, `<span data-testid="import-download-desktop-only">For banks SimpleFIN can't reach, like PayPal. Available in the desktop app.</span>`, "");
  }
  const setup = data.downloadSetup ?? { state: "no-bank" as const };
  if (setup.state === "ready") {
    return wayRow(
      "import-way-download",
      title,
      `Ready: ${escapeHtml(setup.bankNames.join(", "))}. Log in on the bank's site and download the file it gives you.`,
      optionLink("download", "Open bank browser", standalone),
    );
  }
  const missing =
    setup.state === "no-account"
      ? { text: `${escapeHtml(setup.bankName)} has a login URL but no account.`, link: generateBankSetupLink("import-download-setup-bank", standalone, "Link an account") }
      : { text: "For banks SimpleFIN can't reach, like PayPal. No site saved yet.", link: generateBankSetupLink("import-download-setup-bank", standalone, "Add a site") };
  return wayRow("import-way-download", title, missing.text, missing.link, generateSetupStatus(setup));
}

// The folder must be on the user's own machine; each file then gets the steps it needs (#2476).
function folderBlocker(data: ImportHubViewData): string | null {
  return data.serverMode ? "A folder of files is available in the desktop app." : null;
}

function generateFolderPanel(data: ImportHubViewData): string {
  const blocker = folderBlocker(data);
  const action = data.standalone ? "/api/bank-import/batch-folder?standalone=true" : "/api/bank-import/batch-folder";
  const disabled: Record<string, string> = blocker ? { disabled: "disabled" } : {};
  return `
    <form id="batch-import-form" class="import-folder" hx-post="${action}" hx-target="#batch-import-results" hx-indicator="#batch-spinner">
      <h3>A folder of files</h3>
      <p class="import-way-description">Download your banks' files into one folder, then import them together. Each file gets the same steps and check as one file, and one Undo takes them all back.</p>
      <div class="import-folder-row">
        <label for="batch-folder-path" class="sr-only">Import folder</label>
        <input type="text" name="folderPath" id="batch-folder-path" placeholder="No folder chosen"
          value="${escapeHtml(data.serverMode ? "" : data.batchImportFolder || "")}" readonly required data-testid="batch-folder-path" />
        <button type="button" class="btn btn-secondary" data-action="import-select-folder" data-testid="batch-folder-browse"${blocker ? " disabled" : ""}>Browse…</button>
        ${createButton("Scan folder", "secondary", { type: "submit", id: "batch-scan-btn", ...disabled }, true)}
      </div>
      ${blocker ? `<small class="form-hint" data-testid="folder-import-disabled-reason">${escapeHtml(blocker)}</small>` : ""}
      <div id="batch-spinner" class="htmx-indicator import-drop-hint">Scanning the folder…</div>
    </form>
    <div id="batch-import-results" data-error-slot></div>`;
}

function generateMoreWays(data: ImportHubViewData): string {
  const standalone = data.standalone === true;
  return `<details class="import-more-ways" data-testid="import-more-ways">
      <summary>More ways</summary>
      <div class="import-more-ways-body">
        ${generateFolderPanel(data)}
        <p class="import-plan-link">Keep your plan in a spreadsheet? ${appLink(PLAN_IMPORT_URL, "Import your plan", "import-plan-link", standalone, "")} on Plan items.</p>
      </div>
    </details>`;
}

/** The Sync option before a connection exists: the SimpleFIN token form, with the way back. */
function generateSyncOptionPage(standalone: boolean, simpleFin: SimpleFinState): string {
  const url = importHubUrl(standalone);
  const state: LiveConnectionsState = { ...simpleFin, surface: "import", standalone };
  return `
    <section class="page-section" data-testid="import-sync-option">
      <a class="import-back" href="${url}" data-testid="import-back"
         hx-get="${url}" hx-target="#main" hx-push-url="true">‹ Back to Import</a>
      <h2>Connect SimpleFIN</h2>
      <div class="import-sync" data-controller="live-connections" data-testid="import-sync-panel" hx-vals='{"surface": "import"}'>
        <div id="live-connections-content" hx-history="false" data-error-target="#simplefin-error">
          ${generateLiveConnectionsContent(state)}
        </div>
      </div>
    </section>
    <script src="/live-connections-controller.js"></script>
    <script src="/import-controller.js"></script>
  `;
}

function getImportPageStyles(): string {
  return `
    .import-drop {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-4);
      border: 2px dashed var(--border-strong);
      border-radius: var(--card-radius);
      background: var(--surface-sunken);
    }
    .import-drop.is-dragover { border-color: var(--accent); background: var(--accent-tint); }
    .import-drop-icon .txn-row-svg { width: 24px; height: 24px; }
    .import-drop-title { font-weight: 700; }
    .import-drop-hint { color: var(--text-muted); font-size: var(--text-sm); }
    .import-file-input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
    .import-drop:focus-within .import-file-button { outline: 2px solid var(--accent-hover); outline-offset: 2px; }
    .import-ways { margin: 0; padding: 0; list-style: none; }
    .import-way {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      padding: var(--space-3) 0;
      border-top: 1px solid var(--border);
    }
    .import-way-text { flex: 1 1 16rem; min-width: 0; }
    .import-way h3 { margin: 0; font-size: var(--text-base); }
    .import-way-description { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .import-way.is-panel { display: block; }
    .import-more-ways { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .import-more-ways > summary { cursor: pointer; font-weight: 600; min-height: var(--target-min); display: flex; align-items: center; }
    .import-more-ways-body { display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-2); }
    .import-folder h3 { margin: 0; font-size: var(--text-base); }
    .import-folder-row { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    .import-folder-row input { flex: 1 1 12rem; min-width: 0; background: var(--surface-sunken); }
    .import-plan-link { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .import-back { display: inline-block; margin-bottom: var(--space-3); }
    .import-plan-link a { color: var(--accent); }
    @media (max-width: 767.98px) {
      .import-drop .btn, .import-way .btn, .import-folder-row .btn { min-height: 44px; }
      .import-way-action, .import-way-action .btn { width: 100%; justify-content: center; }
    }
  `;
}
