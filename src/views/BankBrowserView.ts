import { escapeHtml } from "./BaseView";
import { renderEmptyState } from "./components/EmptyState";
import { appLink } from "./ImportResultView";
import {
  BankBrowserEntry,
  BankBrowserTab,
  DownloadSetup,
  groupAccountsByBank,
} from "./helpers/BankBrowserHelpers";

const BANK_SETUP_URL = "/api/bank-setup";

// Re-export for callers that still reference BankBrowserAccount
export type BankBrowserAccount = BankBrowserEntry;

export { BankBrowserEntry, BankBrowserTab };

export interface BankBrowserOptions {
  setup?: DownloadSetup;
  /** The bank whose tab opens first; the first tab when absent or unknown. */
  activeBankId?: number;
  standalone?: boolean;
}

const BROWSER_STEPS = ["Log in", "Download your statement as CSV", "Confirm columns"];

export function generateBankBrowserPanel(
  entries: BankBrowserEntry[],
  options: BankBrowserOptions = {},
): string {
  const tabs = groupAccountsByBank(entries);

  if (tabs.length === 0) {
    return `${options.setup ? generateSetupStatus(options.setup) : ""}${generateEmptyState(options.standalone === true)}`;
  }

  const found = tabs.findIndex((tab) => tab.tabId === String(options.activeBankId));
  const activeIndex = found === -1 ? 0 : found;

  const tabButtons = tabs
    .map(
      (tab, i) => `
      <button
        class="browser-tab ${i === activeIndex ? "active" : ""}"
        data-tab-id="${tab.tabId}"
        data-testid="browser-tab-${tab.tabId}"
      >${escapeHtml(tab.tabLabel)}</button>`
    )
    .join("");

  const webviews = tabs
    .map(
      (tab, i) => `
      <div
        class="webview-container ${i === activeIndex ? "active" : ""}"
        data-webview-id="${tab.tabId}"
        data-testid="webview-container-${tab.tabId}"
      >
        <webview
          id="webview-${tab.tabId}"
          src="${escapeHtml(tab.url)}"
          partition="persist:bank-browsing"
          style="width: 100%; height: 100%;"
          data-testid="webview-${tab.tabId}"
          data-tab-id="${tab.tabId}"
          data-accounts='${JSON.stringify(tab.accounts.map((e) => ({ id: e.account.id, name: e.account.name }))).replace(/'/g, "&#39;")}'
          useraccessiblefiles="true"
          allowpopups="true"
        ></webview>
      </div>`
    )
    .join("");

  const activeTab = tabs[activeIndex];

  return `
    <div class="bank-browser" data-testid="bank-browser">
      ${generateBrowserSteps()}
      <div class="browser-toolbar">
        <div class="browser-tabs">${tabButtons}</div>
        <div class="browser-nav">
          <button class="browser-nav-btn" title="Back" data-testid="browser-back">&larr;</button>
          <button class="browser-nav-btn" title="Forward" data-testid="browser-forward">&rarr;</button>
          <button class="browser-nav-btn" title="Reload" data-testid="browser-reload">&#x21bb;</button>
          <span class="browser-url" id="browser-url" data-testid="browser-url">${escapeHtml(activeTab.url)}</span>
        </div>
      </div>
      <div class="browser-viewport" style="position: relative;">
        ${webviews}
      </div>
    </div>

    <div id="download-notification" class="download-notification" style="display: none;" data-testid="download-notification">
      <span id="download-filename"></span>
      <span class="download-status">Processing...</span>
    </div>

    <script src="/bank-browser-controller.js"></script>
  `;
}

// The controller moves aria-current as the user progresses; the page starts at step 1.
function generateBrowserSteps(): string {
  const items = BROWSER_STEPS.map((label, i) => {
    const current = i === 0 ? ` aria-current="step" class="is-current"` : "";
    return `<li data-step="${i + 1}"${current}><span class="step-number">${i + 1}</span> ${escapeHtml(label)}</li>`;
  }).join("");
  return `<ol class="browser-steps" data-testid="browser-steps">${items}</ol>`;
}

function generateEmptyState(standalone: boolean): string {
  return `<div data-testid="browser-empty-state">${renderEmptyState({
    message: "No Banks Configured. Add your bank's login URL and link your accounts to it on Bank Setup.",
    actionLabel: "Set up a bank",
    actionUrl: BANK_SETUP_URL,
    mainWindow: standalone,
  })}</div>`;
}

export function generateBankSetupLink(testId: string, standalone = false, label = "Set up a bank"): string {
  return appLink(BANK_SETUP_URL, label, testId, standalone);
}

/** The steps before a download can land in an account; empty once every step is met. */
export function generateSetupStatus(setup: DownloadSetup): string {
  if (setup.state === "ready") return "";
  const bankAdded = setup.state !== "no-bank";
  const mark = (label: string, done: boolean) => `<span>${label} ${done ? "✓" : "✗"}</span>`;
  return `<p class="setup-status" role="status" data-testid="setup-status">${mark("Bank added", bankAdded)} · ${mark("Account linked", false)} · <span class="setup-status-goal">Ready to download</span></p>`;
}

export function getSetupStatusStyles(): string {
  return `
    .setup-status {
      margin: 0.5rem 0;
      font-size: 0.85rem;
      color: var(--muted-color);
    }
    .setup-status-goal {
      opacity: 0.7;
    }
  `;
}

export function getBankBrowserStyles(): string {
  return `
    ${getSetupStatusStyles()}
    .browser-steps {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      margin: 0;
      padding: 0.5rem 0.75rem;
      list-style: none;
      font-size: 0.85rem;
      color: var(--muted-color);
      background: var(--surface-muted);
      border-bottom: 1px solid var(--border-color);
    }
    .browser-steps li.is-current {
      color: var(--text-color);
      font-weight: 600;
    }
    .step-number {
      display: inline-block;
      width: 1.4rem;
      height: 1.4rem;
      line-height: 1.4rem;
      margin-right: 0.25rem;
      text-align: center;
      border-radius: 50%;
      border: 1px solid var(--border-color);
    }
    .browser-steps li.is-current .step-number {
      background: var(--primary-color);
      border-color: var(--primary-color);
      color: var(--text-on-color);
    }
    .bank-browser {
      border: 1px solid var(--border-color);
      border-radius: 8px;
      overflow: hidden;
      margin-top: 1.5rem;
    }
    .browser-toolbar {
      background: var(--surface-muted);
      border-bottom: 1px solid var(--border-color);
      padding: 0;
    }
    .browser-tabs {
      display: flex;
      gap: 0;
      border-bottom: 1px solid var(--border-color);
      padding: 0.5rem 0.5rem 0;
    }
    .browser-tab {
      padding: 0.5rem 1rem;
      border: 1px solid transparent;
      border-bottom: none;
      background: transparent;
      cursor: pointer;
      font-size: 0.85rem;
      border-radius: 6px 6px 0 0;
      color: var(--muted-color);
      position: relative;
      top: 1px;
    }
    .browser-tab:hover {
      background: var(--surface-color);
      color: var(--text-color);
    }
    .browser-tab.active {
      background: var(--surface-color);
      border-color: var(--border-color);
      color: var(--text-color);
      font-weight: 500;
    }
    .browser-nav {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.5rem;
    }
    .browser-nav-btn {
      width: 28px;
      height: 28px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      background: var(--surface);
      cursor: pointer;
      font-size: 1rem;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--muted-color);
    }
    .browser-nav-btn:hover {
      background: var(--surface-muted);
      color: var(--text-color);
    }
    .browser-url {
      flex: 1;
      padding: 0.25rem 0.5rem;
      font-size: 0.8rem;
      color: var(--muted-color);
      background: var(--surface-color);
      border: 1px solid var(--border-color);
      border-radius: 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-left: 0.25rem;
    }
    .browser-viewport {
      height: calc(100vh - 180px);
      min-height: 400px;
      position: relative;
    }
    .webview-container {
      display: none;
      width: 100%;
      height: 100%;
      position: absolute;
      top: 0;
      left: 0;
    }
    .webview-container.active {
      display: block;
    }
    .download-notification {
      position: fixed;
      bottom: 1rem;
      right: 1rem;
      background: var(--surface-color);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 0.75rem 1rem;
      box-shadow: 0 2px 12px rgba(0,0,0,0.15);
      display: flex;
      align-items: center;
      gap: 0.75rem;
      z-index: 1000;
      font-size: 0.85rem;
    }
    .download-status {
      color: var(--muted-color);
      font-style: italic;
    }
    .download-notification.download-error {
      border-color: var(--danger-border);
      background: var(--danger-tint);
    }
    .download-notification.download-error .download-status {
      color: var(--danger);
      font-style: normal;
    }
    .account-selector-overlay {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0,0,0,0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 100;
    }
    .account-selector-box {
      background: var(--surface-color);
      border-radius: 8px;
      padding: 1.5rem 2rem;
      text-align: center;
      min-width: 260px;
      max-width: 360px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.2);
    }
    .account-selector-title {
      font-weight: 600;
      margin-bottom: 0.5rem;
      margin-top: 0;
    }
    .account-selector-filename {
      font-size: 0.8rem;
      color: var(--muted-color);
      margin-bottom: 1rem;
    }
    .account-selector-buttons {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
  `;
}
