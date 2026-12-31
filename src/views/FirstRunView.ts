// The first five minutes: connect a bank or drop a CSV, then see the ratio; the start page before them is HowItWorksView.

import { formatMoney, wrapWithNavigation, escapeHtml, plural } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { bucketColor } from "./components/BucketColor";
import {
  CONTENT_TARGET,
  SIMPLEFIN_PRICE,
  SIMPLEFIN_TOKEN_URL,
  busyLabel,
  generateErrorSlot,
  getLiveConnectionsStyles,
} from "./LiveConnectionsView";
import { formatMonthDisplay } from "../utils/dateUtils";
import { FIRST_RUN_CONNECT_URL } from "./HowItWorksView";
import type { ColumnRole, DetectedMapping } from "../models/CsvColumnMapping";
import type { MonthsRatio } from "../services/BudgetRuleService";

export interface FirstRunImportSummary {
  imported: number;
  duplicates: number;
  skipped: number;
}

export interface FirstRunMappingInput {
  detected: DetectedMapping;
  sessionId: string;
  accountName: string;
  accountType: string;
  rowCount: number;
}

export interface FirstRunRatioInput {
  /** Null when no month had any transactions. */
  ratio: MonthsRatio | null;
  /** Newest month with charges to plan from, YYYY-MM; null when nothing came in. */
  planMonth: string | null;
  source: FirstRunSource;
}

/** Where the transactions came from: a CSV (what was imported) or a bank sync (what synced). */
export type FirstRunSource =
  | { kind: "csv"; summary: FirstRunImportSummary }
  | { kind: "sync"; transactions: number; accounts: number; failedAccounts: string[]; skipped: number };

const ROLE_LABELS: Record<ColumnRole, string> = {
  date: "Date",
  description: "Description",
  amount: "Amount",
  debit: "Money out",
  credit: "Money in",
  type_indicator: "Debit/Credit marker",
  category: "Category",
  balance: "Balance",
  account: "Account",
  reference: "Reference",
  skip: "Ignored",
};

const DATE_FORMATS = ["YYYY-MM-DD", "YYYY/MM/DD", "MM/DD/YYYY", "MM-DD-YYYY", "M/D/YYYY", "M/D/YY"];

function styles(): string {
  return `
    <style>
      .first-run { max-width: 720px; margin: 0 auto; padding: 2rem 1rem 3rem; }
      .first-run .first-run-hero { font-size: 2rem; margin: 0 0 0.5rem; color: var(--text-color); }
      .first-run h2 { font-size: 1.4rem; margin: 0 0 0.5rem; color: var(--text-color); }
      .first-run-lede { font-size: 1.05rem; color: var(--muted-color); margin: 0 0 1.5rem; }
      .first-run-card { border: 1px solid transparent; border-radius: 10px; padding: 1.5rem; background: var(--card-bg); box-shadow: var(--card-shadow); }
      .first-run-field { display: block; margin: 0 0 1rem; }
      .first-run-field span { display: block; font-weight: 600; margin-bottom: 0.35rem; color: var(--text-color); }
      .first-run-field input[type="file"], .first-run-field textarea { display: block; width: 100%; }
      .first-run-field textarea { font-family: var(--font-mono); padding: 0.5rem; font-size: 1rem; }
      .first-run-field input[type="text"], .first-run-field select { width: 100%; padding: 0.5rem; font-size: 1rem; }
      .first-run-hint { color: var(--muted-color); font-size: 0.9rem; margin: 0.35rem 0 0; }
      .first-run-actions { margin-top: 1.25rem; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
      .first-run-table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
      .first-run-table th, .first-run-table td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); }
      .first-run-secondary { margin-top: 1.5rem; color: var(--muted-color); display: flex; align-items: center; gap: 1.25rem; flex-wrap: wrap; }
      .ratio-bar { display: flex; height: 48px; border-radius: 8px; overflow: hidden; margin: 1rem 0 0.5rem; }
      .ratio-segment + .ratio-segment::before { content: ""; position: absolute; top: 0; bottom: 0; left: -1px; width: 2px; background: var(--ground); }
      .ratio-segment { position: relative; display: flex; align-items: center; justify-content: center; color: var(--text-on-color); font-weight: 600; font-size: 0.95rem; }
      .ratio-list { list-style: none; padding: 0; margin: 1rem 0 0; }
      .ratio-list li { display: flex; justify-content: space-between; gap: 1rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border-color); }
      .ratio-name { font-weight: 600; color: var(--text-color); }
      .ratio-numbers { color: var(--muted-color); }
      .first-run-summary { background: var(--bg-color); border-radius: 8px; padding: 0.75rem 1rem; color: var(--muted-color); font-size: 0.9rem; margin: 1.25rem 0 0; }
      .first-run .alert { margin: 0 0 1.25rem; }
      .first-run .alert ul { margin: 0.5rem 0 0; padding-left: 1.25rem; }
      .first-run-next { font-size: 1.15rem; margin: 1.75rem 0 0.35rem; color: var(--text-color); }
      .first-run-plan-how { margin: 0; color: var(--text-color); }
      .first-run-sync-hint { margin: 1rem 0 0; color: var(--muted-color); }
    </style>
  `;
}

function alertBlock(kind: "error" | "info" | "warning", testId: string, message: string, details: string[] = []): string {
  const list = details.length
    ? `<ul>${details.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>`
    : "";
  return `<div class="alert alert-${kind}" role="${kind === "error" ? "alert" : "status"}" data-testid="${testId}"><strong>${escapeHtml(message)}</strong>${list}</div>`;
}

function errorBlock(message: string, details: string[] = []): string {
  return alertBlock("error", "first-run-error", message, details);
}

/** The token form, one click from the start page (#2298). */
export function generateFirstRunConnectContent(): string {
  return `
    <div data-testid="first-run-connect">
      ${renderPurposeLine("first-run-connect")}
      <p class="first-run-lede">
        fi-fore pulls your transactions through SimpleFIN Bridge. You pay them ${SIMPLEFIN_PRICE}; your bank login never reaches fi-fore.
      </p>
      <form class="first-run-card"
            hx-post="/api/live-connections/simplefin/connect" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="find button[type='submit']">
        <label class="first-run-field" for="first-run-token">
          <span>Setup token</span>
          <textarea id="first-run-token" name="setup_token" rows="3"
                    autocomplete="off" autocapitalize="off" spellcheck="false"
                    data-testid="first-run-token"></textarea>
        </label>
        <p class="first-run-hint">
          <a href="${SIMPLEFIN_TOKEN_URL}" target="_blank" rel="noopener noreferrer">Get a token at SimpleFIN Bridge</a>
        </p>
        ${generateErrorSlot()}
        <div class="first-run-actions">
          <button type="submit" class="btn btn-primary" data-testid="first-run-connect-submit">
            ${busyLabel("Connect", "Connecting…")}
          </button>
        </div>
      </form>
      <div class="first-run-secondary">
        <a href="/first-run" data-testid="first-run-back">‹ Back to the start page</a>
        <a href="/first-run/csv" data-testid="first-run-csv-link">No SimpleFIN? Import a CSV instead</a>
      </div>
    </div>
  `;
}

/** Connect your bank */
export function generateFirstRunConnectPage(options: { resume?: string } = {}): string {
  const content = `
    ${styles()}
    ${getLiveConnectionsStyles()}
    <div class="first-run" id="live-connections-content" data-controller="live-connections"
         data-error-target="#simplefin-error" hx-vals='{"surface":"first-run"}' hx-history="false">
      ${options.resume ?? generateFirstRunConnectContent()}
    </div>
    <script src="/live-connections-controller.js"></script>
  `;
  return wrapWithNavigation("Connect your bank", content);
}

export function generateFirstRunUploadPage(options: {
  error?: { message: string; details?: string[] };
} = {}): string {
  const content = `
    ${styles()}
    <div class="first-run" data-testid="first-run-upload">
      <h2 class="first-run-hero">Drop in a bank CSV. See your 50/30/20.</h2>
      ${renderPurposeLine("first-run-upload")}
      ${options.error ? errorBlock(options.error.message, options.error.details) : ""}
      <form class="first-run-card" action="/first-run/upload" method="POST" enctype="multipart/form-data">
        <label class="first-run-field">
          <span>Your bank's CSV</span>
          <input type="file" name="file" accept=".csv,text/csv" required data-testid="first-run-file" />
        </label>
        <label class="first-run-field">
          <span>Name this account</span>
          <input type="text" name="accountName" value="Checking" maxlength="80" data-testid="first-run-account-name" />
          <p class="first-run-hint">Everything in this file is filed under this account. Rename it later if you like.</p>
        </label>
        <label class="first-run-field">
          <span>Account type</span>
          <select name="accountType" data-testid="first-run-account-type">
            <option value="cash" selected>Cash / checking</option>
            <option value="credit">Credit card</option>
            <option value="investment">Investment</option>
          </select>
        </label>
        <div class="first-run-actions">
          <button type="submit" class="btn btn-primary" data-testid="first-run-upload-submit">Show my ratio</button>
        </div>
      </form>
    </div>
  `;
  return wrapWithNavigation("First run", content);
}

export function generateFirstRunMappingPage(input: FirstRunMappingInput): string {
  const { detected, rowCount } = input;
  const rows = detected.columns
    .map((column) => {
      const header = column.header || `Column ${column.index + 1}`;
      const sample = detected.sampleRows
        .slice(0, 1)
        .map((row) => row[column.index] || "")
        .join("");
      return `<tr><td>${escapeHtml(header)}</td><td data-testid="first-run-role-${column.index}">${ROLE_LABELS[column.role]}</td><td>${escapeHtml(sample)}</td></tr>`;
    })
    .join("");

  const hidden = detected.columns
    .map(
      (column) =>
        `<input type="hidden" name="role_${column.index}" value="${column.role}" />`,
    )
    .join("");

  const content = `
    ${styles()}
    <div class="first-run" data-testid="first-run-mapping">
      <h2 class="first-run-hero">Here's how we read the file</h2>
      ${renderPurposeLine("first-run-mapping")}
      <p class="first-run-lede">
        ${rowCount} row${rowCount === 1 ? "" : "s"} found. Everything goes into
        <strong>${escapeHtml(input.accountName)}</strong>.
      </p>
      <form action="/first-run/import" method="POST">
        <input type="hidden" name="sessionId" value="${escapeHtml(input.sessionId)}" />
        <input type="hidden" name="accountName" value="${escapeHtml(input.accountName)}" />
        <input type="hidden" name="accountType" value="${escapeHtml(input.accountType)}" />
        <input type="hidden" name="columnCount" value="${detected.columns.length}" />
        <input type="hidden" name="skipHeaderRows" value="${detected.skipHeaderRows}" />
        ${hidden}
        <table class="first-run-table" data-testid="first-run-columns">
          <thead><tr><th>Column</th><th>We think it is</th><th>First value</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <label class="first-run-field">
          <span>Date format</span>
          <select name="dateFormat" data-testid="first-run-date-format">
            ${DATE_FORMATS.map(
              (format) =>
                `<option value="${format}"${format === detected.dateFormat ? " selected" : ""}>${format}</option>`,
            ).join("")}
          </select>
        </label>
        <label class="first-run-field">
          <span>
            <input type="checkbox" name="invertSign"${detected.invertSign ? " checked" : ""} data-testid="first-run-invert-sign" />
            Flip the sign (my bank lists spending as positive)
          </span>
        </label>
        <div class="first-run-actions">
          <button type="submit" class="btn btn-primary" data-testid="first-run-import">Import ${rowCount} row${rowCount === 1 ? "" : "s"} and show my ratio</button>
        </div>
      </form>
    </div>
  `;
  return wrapWithNavigation("Check the import", content);
}

function summaryLine(source: FirstRunSource): string {
  if (source.kind === "sync") {
    return `<p class="first-run-summary" data-testid="first-run-import-summary">SimpleFIN synced ${plural(source.transactions, "transaction", "transactions")} from ${plural(source.accounts, "account", "accounts")}${leftOutNote(source.skipped)}.</p>`;
  }
  const { summary } = source;
  return `<p class="first-run-summary" data-testid="first-run-import-summary">
         Imported ${summary.imported} transaction${summary.imported === 1 ? "" : "s"}${summary.duplicates ? ` · ${summary.duplicates} already here, skipped` : ""}${leftOutNote(summary.skipped)}.
       </p>`;
}

function leftOutNote(skipped: number): string {
  return skipped > 0 ? ` · ${plural(skipped, "row", "rows")} couldn't be read and ${skipped === 1 ? "was" : "were"} left out` : "";
}

function failedAccountsAlert(source: FirstRunSource): string {
  if (source.kind !== "sync" || source.failedAccounts.length === 0) return "";
  const names = source.failedAccounts.join(", ");
  return `<div class="alert alert-warning" role="status" data-testid="first-run-failed-accounts">
      SimpleFIN couldn't sync ${escapeHtml(names)}. The ratio below is from the accounts that did sync;
      <a href="/api/import?option=sync">try again in Import</a>.
    </div>`;
}

function ratioBlock(ratio: MonthsRatio | null, source: FirstRunSource): string {
  if (!ratio) {
    return errorBlock("No spending found in those months yet, so there is no ratio to show.");
  }
  // Savings holds income left over too, so an income-only month has a share but nothing spent (#1501).
  const noSpending = ratio.spent === 0 || ratio.buckets.every((bucket) => bucket.percentage === 0);

  const monthsLabel =
    ratio.months.length === 1
      ? formatMonthDisplay(ratio.months[0], "long")
      : `${formatMonthDisplay(ratio.months[0])} – ${formatMonthDisplay(ratio.months[ratio.months.length - 1])}`;
  const monthsIn = source.kind === "csv" ? "in your file" : "synced";

  const segments = ratio.buckets
    .filter((bucket) => bucket.percentage > 0)
    .map(
      (bucket) =>
        `<div class="ratio-segment" style="width: ${bucket.percentage}%; background: ${bucketColor(bucket.name, bucket.colorCode)};" data-testid="first-run-segment-${bucket.name.toLowerCase()}">${bucket.percentage.toFixed(1)}%</div>`,
    )
    .join("");

  const rows = ratio.buckets
    .map(
      (bucket) => `
        <li data-testid="first-run-bucket-${bucket.name.toLowerCase()}">
          <span class="ratio-name">${escapeHtml(bucket.name)}</span>
          <span class="ratio-numbers">
            <strong>${bucket.percentage.toFixed(1)}%</strong>
            · ${formatMoney(bucket.amount)}/mo
            · target ${bucket.targetPercentage}%
          </span>
        </li>`,
    )
    .join("");

  const uncategorizedLine = ratio.uncategorizedAmount
    ? `<p class="first-run-summary" data-testid="first-run-uncategorized">
         ${formatMoney(ratio.uncategorizedAmount)}/mo of spending isn't in a bucket yet, so the split above doesn't count it.
         Review those transactions and it will be.
       </p>`
    : "";

  return `
      <p class="first-run-lede" data-testid="first-run-ratio-months">
        ${escapeHtml(monthsLabel)} · ${formatMoney(ratio.monthlyIncome)}/mo income · ${ratio.months.length} month${ratio.months.length === 1 ? "" : "s"} ${monthsIn}
      </p>
      ${
        noSpending && !ratio.uncategorizedAmount
          ? errorBlock("No spending found in those months yet, so there is no ratio to show.")
          : noSpending
            ? ""
            : `
      <div class="ratio-bar" role="img" aria-label="Needs, Wants and Savings share of your spending">${segments}</div>
      <ul class="ratio-list">${rows}</ul>`
      }
      ${uncategorizedLine}`;
}

function planStep(planMonth: string | null): string {
  if (!planMonth) {
    return `
      <div class="first-run-actions">
        <a class="btn btn-primary" href="/days" data-testid="first-run-next-step">Open Check-in</a>
      </div>`;
  }
  return `
      <h3 class="first-run-next">Next, add your plan</h3>
      <p class="first-run-plan-how" data-testid="first-run-plan-how">
        Pick a charge that repeats, such as rent or pay. Under <strong>Other</strong>, choose
        <strong>Create plan item</strong> and say how often it repeats.
      </p>
      <div class="first-run-actions">
        <a class="btn btn-primary" href="/days?month=${escapeHtml(planMonth)}&amp;tab=review" data-testid="first-run-next-step">Plan from your charges</a>
        <a href="/api/forecasts/import?from=first-run" data-testid="first-run-plan-import-link">Keep your plan in a spreadsheet? Import it</a>
      </div>`;
}

/** The ratio and its one next step; a bank sync swaps this straight into the connect screen. */
export function generateFirstRunRatioContent(input: FirstRunRatioInput): string {
  const { source } = input;
  const syncHint =
    source.kind === "csv"
      ? `<p class="first-run-sync-hint" data-testid="first-run-sync-hint">
          Get this every week without files? <a href="${FIRST_RUN_CONNECT_URL}">Connect your bank</a>
        </p>`
      : "";

  return `
    <div data-testid="first-run-ratio">
      <h2 class="first-run-hero">Your 50/30/20, from your own numbers</h2>
      ${renderPurposeLine("first-run-ratio")}
      ${failedAccountsAlert(source)}
      ${ratioBlock(input.ratio, source)}
      ${summaryLine(source)}
      ${planStep(input.planMonth)}
      ${syncHint}
    </div>
  `;
}

export function generateFirstRunRatioPage(input: FirstRunRatioInput): string {
  const content = `
    ${styles()}
    <div class="first-run">
      ${generateFirstRunRatioContent(input)}
    </div>
  `;
  return wrapWithNavigation("Your ratio", content);
}
