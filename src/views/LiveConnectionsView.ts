import { wrapWithNavigation, escapeHtml, formatMoney, plural } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { getAccountTypeLabel } from "./AccountsView";
import { renderLocalAge, renderLocalDate } from "./components/LocalDate";
import { renderEmptyState } from "./components/EmptyState";
import { renderBalanceCheck } from "./components/BalanceCheck";
import { renderHistoryRange, getHistoryRangeStyles } from "./components/HistoryRange";
import type { HistoryRange } from "../services/TransactionService";
import type { BalanceCheck } from "../models/BankBalance";
import { AccountType } from "../models/Account";
import { BankLiveConnectionListing, BankLiveConnectionSyncStatus } from "../models/BankLiveConnection";
import { SYNC_CADENCE_WORDS } from "../utils/syncWindow";
import type { SimpleFinHold, SimpleFinRequestUsage } from "../models/SimpleFinUsage";
import { SIMPLEFIN_PROVIDER } from "../adapters/SimpleFinAdapter";
import { SIMPLEFIN_BRIDGE_URL, resolveReconnectUrl } from "../adapters/SimpleFinReconnect";
import { parseDbTimestamp } from "../utils/dateUtils";
import { accountDefaultLine, appLink, importedSpan, recurringLine, repeatMerchantsLine, unreadableRowsLine } from "./ImportResultView";
import { importOptionUrl } from "./ImportHubView";
import { MANUAL_ADD_URL, SIMPLEFIN_PRICE } from "./components/AddAccount";
import { renderBankMissingLine, renderBankProblem } from "./components/BankLinkHelp";
import { getSimpleFinProblemStyles, NEW_TOKEN_ANCHOR, renderAccountProblem, renderSimpleFinProblems, simpleFinPageLink } from "./components/SimpleFinProblem";
import { simpleFinProblemKind } from "../models/SimpleFinProblem";
import type { SimpleFinErrorEntry } from "../adapters/SimpleFinClient";
import type {
  SimpleFinMapping,
  SimpleFinMappingOption,
  SimpleFinMappingRow,
  SimpleFinSyncResult,
} from "../services/SimpleFinSyncService";

// Import is the hub (#734); managing a connection stays on this page (#737).
const IMPORT_HUB_SYNC_URL = "/api/import?option=sync";
const BANK_CONNECTIONS_URL = "/api/live-connections";
const REVIEW_URL = "/days?tab=review";
export const SIMPLEFIN_TOKEN_URL = SIMPLEFIN_BRIDGE_URL;
export { SIMPLEFIN_PRICE };
// A week of "N days ago" reads at a glance; an older sync reads better as its date.
const RELATIVE_SYNC_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
export const CONTENT_TARGET = "#live-connections-content";
const ERROR_TARGET = "#simplefin-error";
/** The account select's value for "create an account from this row". */
export const NEW_ACCOUNT_OPTION = "new";

export interface LiveConnectionsState {
  /** An Access URL is saved, whether or not any account is linked yet. */
  connected: boolean;
  connections: BankLiveConnectionListing[];
  syncResult?: SimpleFinSyncResult;
  errorMessage?: string;
  /** "import": rendered inside the Import hub (#735); "first-run": inside the Connect your bank screen (#795). */
  surface?: "import" | "first-run";
  /** Inside the standalone Import window, whose links to app pages go to the main window (#509). */
  standalone?: boolean;
  /** Injected by tests; the page always renders against the real clock. */
  now?: Date;
  /** The bank's balance against fi-fore's, by account id, for accounts the bank has reported on (#748). */
  balanceChecks?: Record<number, BalanceCheck>;
  /** Each account's first and last stored day, by account id (#1113). */
  historyRanges?: Record<number, HistoryRange>;
  /** fi-fore's SimpleFIN requests in the last 24 hours, and the guard on Sync now (#2441). */
  usage?: SimpleFinRequestUsage;
  /** SimpleFIN accounts a sync returned that no link holds (#2475). */
  unlinkedCount?: number;
  /** The sample household: its links show how SimpleFIN looks, but there is no token to sync with (#2456). */
  sample?: boolean;
  /** Repeating charges in the history the plan lacks, counted after a sync that imported rows (#2158). */
  recurringCount?: number;
}

/** `content` replaces the connected view, as when Add account opens the page on the mapping (#1294). */
export function generateLiveConnectionsView(state: LiveConnectionsState, content?: string): string {
  // hx-history="false": htmx would otherwise cache this page, bank balances included, in localStorage.
  const page = `
    ${getLiveConnectionsStyles()}
    <section class="page-section" data-controller="live-connections">
      <div class="section-header">
        ${renderPurposeLine("bank-connections")}
        <p class="section-description">
          <a href="${IMPORT_HUB_SYNC_URL}" data-testid="bank-connections-import-link"
             hx-get="${IMPORT_HUB_SYNC_URL}" hx-target="#main" hx-push-url="true">Go to Import ›</a>
        </p>
      </div>

      <div id="live-connections-content" hx-history="false" data-error-target="${ERROR_TARGET}">
        ${content ?? generateLiveConnectionsContent(state)}
      </div>
    </section>
    <script src="/live-connections-controller.js"></script>
  `;

  return wrapWithNavigation("SimpleFIN connection", page, "bank-connections");
}

export function generateLiveConnectionsContent(state: LiveConnectionsState): string {
  if (state.surface === "import") return generateImportSyncContent(state);
  if (state.surface === "first-run") return generateFirstRunRetry(state.errorMessage);
  const table = state.connections.length > 0 ? generateConnectionsTable(state.connections, false, state) : "";
  if (!state.connected) return generateConnectEmptyState();
  return `
    ${generateSimpleFinHeader(state.errorMessage, state.usage, state.sample === true)}
    ${renderSimpleFinProblems(state.connections, { unlinkedCount: state.unlinkedCount, onConnectionPage: true, rowsShown: true })}
    ${generateNewTokenForm(state.connections)}
    ${state.syncResult ? generateSyncSummary(state.syncResult, false, state.recurringCount) : ""}
    ${table || `<p class="empty-state" data-testid="no-accounts-linked">No accounts linked yet. Use Manage accounts to link one.</p>`}
  `;
}

// Where lost access is fixed: a new setup token replaces the old one and keeps the links (#2475).
function generateNewTokenForm(connections: BankLiveConnectionListing[]): string {
  if (!connections.some((c) => !c.account_closed_on && simpleFinProblemKind(c) === "access")) return "";
  return `<section class="simplefin-new-token" id="${NEW_TOKEN_ANCHOR}" data-testid="simplefin-new-token" aria-labelledby="${NEW_TOKEN_ANCHOR}-heading">
      <h3 id="${NEW_TOKEN_ANCHOR}-heading">Paste a new setup token</h3>
      ${generateTokenForm(false)}
    </section>`;
}

const REQUEST_COUNT_ID = "simplefin-request-count";

// Give the information and let the user decide (#2441): the count is fi-fore's own, SimpleFIN exposes none.
function generateRequestCount(usage: SimpleFinRequestUsage | undefined): string {
  if (!usage) return "";
  const asked = `fi-fore asked SimpleFIN ${plural(usage.count, "time", "times")} in the last 24 hours.`;
  const text = usage.hold
    ? `${asked} ${holdReason(usage)} Sync now opens in ${usage.hold.hours}h.`
    : `${asked} SimpleFIN expects ${usage.limit} or fewer.`;
  return `<span id="${REQUEST_COUNT_ID}" class="sync-request-count" data-testid="${REQUEST_COUNT_ID}">${text}</span>`;
}

function holdReason(usage: SimpleFinRequestUsage): string {
  const consequence = "it disables the token: you'd have to reconnect.";
  return usage.hold?.reason === "warning"
    ? `SimpleFIN sent a warning, and if requests go on ${consequence}`
    : `SimpleFIN expects ${usage.limit} or fewer, and past that ${consequence}`;
}

const SAMPLE_NO_SYNC = "The sample household doesn't sync with SimpleFIN.";

function generateSyncNowGroup(testId: string, usage: SimpleFinRequestUsage | undefined, sample = false): string {
  if (sample) {
    return `<div class="sync-now-group">
          ${generateSyncNowButton(testId, undefined, true)}
          <span id="${REQUEST_COUNT_ID}" class="sync-request-count" data-testid="simplefin-sample-no-sync">${SAMPLE_NO_SYNC}</span>
        </div>`;
  }
  return `<div class="sync-now-group">
          ${generateSyncNowButton(testId, usage)}
          ${generateRequestCount(usage)}
        </div>`;
}

/** Open accounts SimpleFIN syncs; a closed one keeps its link but isn't synced (#1888). */
export function openSimpleFinLinks(connections: BankLiveConnectionListing[]): BankLiveConnectionListing[] {
  return connections.filter((c) => c.provider === SIMPLEFIN_PROVIDER && !c.account_closed_on);
}

function nameList(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// Connected but nothing synced yet: what SimpleFIN will bring, and when (#2475).
function generateFirstSyncLine(links: BankLiveConnectionListing[], usage: SimpleFinRequestUsage | undefined, sample: boolean): string {
  if (sample) return "";
  if (links.length === 0) {
    return `<p class="simplefin-status-line" data-testid="import-hub-no-links">SimpleFIN is connected, but no account is linked to it yet. Manage accounts picks what it brings.</p>`;
  }
  if (links.some((c) => c.last_synced_at)) return "";
  const when = usage?.hold ? `The first sync can run in ${usage.hold.hours}h.` : "The first sync runs when you choose Sync now.";
  return `<p class="simplefin-status-line" data-testid="import-hub-first-sync">SimpleFIN will bring ${escapeHtml(nameList(links.map((c) => c.account_name)))}. ${when}</p>`;
}

/** The Import hub's SimpleFIN way in: the token form, or Sync with SimpleFIN once connected (#735, #2475). */
function generateImportSyncContent(state: LiveConnectionsState): string {
  if (!state.connected) return generateTokenForm(state.standalone === true);
  const standalone = state.standalone === true;
  const links = openSimpleFinLinks(state.connections);
  const summary = state.syncResult ? generateSyncSummary(state.syncResult, standalone, state.recurringCount) : "";
  const reviewable = summary !== "" && !state.syncResult?.skipped && !state.syncResult?.held;
  // After a sync the table shows each account's outcome, row errors included; a held sync has none.
  const table = state.syncResult && !state.syncResult.held && state.connections.length > 0 ? generateConnectionsTable(state.connections, standalone, state) : "";
  const syncNow = links.length > 0 ? generateSyncNowGroup("import-hub-sync-now", state.usage, state.sample === true) : "";
  return `
    <div class="simplefin-header">
      <div class="simplefin-heading">
        <h3>Sync with SimpleFIN</h3>
        <p class="simplefin-status-line" data-testid="import-hub-last-synced">${generateLastSyncedLine(state)}</p>
      </div>
      <div class="simplefin-actions">
        ${syncNow}
        ${state.sample ? "" : generateManageButton("import-hub-manage")}
        ${simpleFinPageLink(BANK_CONNECTIONS_URL, "SimpleFIN connection", "import-hub-bank-connections", standalone)}
      </div>
    </div>
    ${generateFirstSyncLine(links, state.usage, state.sample === true)}
    ${renderSimpleFinProblems(state.connections, { unlinkedCount: state.unlinkedCount, standalone, rowsShown: table !== "" })}
    ${generateErrorSlot(state.errorMessage)}
    ${summary}
    ${reviewable ? `<div class="sync-review">${appLink(REVIEW_URL, "Review and reconcile", "import-review-and-reconcile", standalone)}</div>` : ""}
    ${table}
  `;
}

function generateLastSyncedLine(state: LiveConnectionsState): string {
  const syncedTimes = state.connections
    .filter((c) => c.provider === SIMPLEFIN_PROVIDER && c.last_synced_at)
    .map((c) => ({ value: c.last_synced_at as string, at: parseDbTimestamp(c.last_synced_at as string)?.getTime() ?? 0 }));
  if (syncedTimes.length === 0) return "SimpleFIN hasn't synced yet";
  const latest = syncedTimes.reduce((a, b) => (b.at > a.at ? b : a));
  const recent = (state.now ?? new Date()).getTime() - latest.at < RELATIVE_SYNC_AGE_DAYS * DAY_MS;
  return `SimpleFIN last synced ${recent ? renderLocalAge(latest.value) : renderLocalDate(latest.value)}`;
}

// Own params and disabled-elt (#1294): inside the token form the panel's surface and "find button" leak in.
function manualAddLink(label: string, testId: string, standalone: boolean): string {
  if (standalone) return appLink(MANUAL_ADD_URL, label, testId, true, "");
  return `<a href="${MANUAL_ADD_URL}" hx-get="${MANUAL_ADD_URL}" hx-target="#main" hx-push-url="true" hx-params="none"
             hx-disabled-elt="this" data-testid="${testId}">${escapeHtml(label)}</a>`;
}

/** A failed connect on the Import hub: the reason, then manual add as the way on. */
export function generateConnectError(message: string, standalone: boolean): string {
  const manual = manualAddLink("add the account manually", "simplefin-connect-manual-add", standalone);
  return `<div class="alert alert-error">${escapeHtml(message)} Or ${manual} instead.</div>`;
}

function generateTokenForm(standalone: boolean): string {
  return `
    <form class="simplefin-connect"
          hx-post="/api/live-connections/simplefin/connect" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="find button[type='submit']">
      <p>
        Paste a SimpleFIN setup token to sync your bank automatically.
        <a href="${SIMPLEFIN_TOKEN_URL}" target="_blank" rel="noopener noreferrer">Get a token</a>
        — SimpleFIN costs ${SIMPLEFIN_PRICE}, paid by you.
      </p>
      <label for="simplefin-token-input">SimpleFIN setup token</label>
      <textarea id="simplefin-token-input" name="setup_token" rows="3" required
                autocomplete="off" autocapitalize="off" spellcheck="false"
                data-testid="simplefin-token-input"></textarea>
      ${generateErrorSlot()}
      <div class="simplefin-actions">
        <button type="submit" class="btn btn-primary" data-testid="simplefin-connect">
          ${busyLabel("Connect", "Connecting…")}
        </button>
      </div>
      <p class="simplefin-manual-add">Bank not on SimpleFIN? ${manualAddLink("Add the account manually", "simplefin-manual-add", standalone)}.</p>
    </form>
  `;
}

// The login or account an errlist entry names, by name; null when SimpleFIN's ids match nothing shown.
function noticeSubject(notice: SimpleFinErrorEntry, mapping: SimpleFinMapping): string | null {
  const connections = mapping.connections ?? [];
  if (notice.account_id) {
    const account = connections.flatMap((c) => c.accounts).find((a) => a.id === notice.account_id)
      ?? mapping.rows.find((row) => row.id === notice.account_id);
    return account?.name ?? null;
  }
  if (notice.conn_id) return connections.find((c) => c.id === notice.conn_id)?.name ?? null;
  return null;
}

// What SimpleFIN sent back, so a login missing its accounts can be told apart from one that is fine (#1466).
function renderReturnedConnections(mapping: SimpleFinMapping): string {
  const connections = mapping.connections ?? [];
  if (connections.length === 0) return "";
  const items = connections
    .map((connection) => {
      const accounts = connection.accounts.length
        ? `<ul>${connection.accounts.map((a) => `<li>${escapeHtml(a.name)} <span class="simplefin-returned-id">${escapeHtml(a.id)}</span></li>`).join("")}</ul>`
        : `<p class="simplefin-returned-none">No accounts returned</p>`;
      return `<li data-testid="simplefin-returned-connection"><strong>${escapeHtml(connection.name)}</strong> <span class="simplefin-returned-id">${escapeHtml(connection.id)}</span>${accounts}</li>`;
    })
    .join("");
  return `<details class="simplefin-returned" data-testid="simplefin-returned"><summary>What SimpleFIN returned</summary><ul>${items}</ul></details>`;
}

export function generateSimpleFinMapping(mapping: SimpleFinMapping, surface?: "first-run", standalone = false): string {
  const firstRun = surface === "first-run";
  const help = { firstRun, standalone };
  const problems = mapping.notices.map((n) => renderBankProblem(n.code, noticeSubject(n, mapping), help)).join("");
  const notices = problems + renderReturnedConnections(mapping);
  const missingLine = renderBankMissingLine(help);
  if (mapping.rows.length === 0 && firstRun) {
    return generateFirstRunRetry("SimpleFIN didn't return any accounts. Add one at SimpleFIN Bridge, then try again.", notices + missingLine);
  }
  if (mapping.rows.length === 0) {
    return `
      ${generateSimpleFinHeader()}
      ${notices}
      <p class="empty-state">SimpleFIN didn't return any accounts. Add one at SimpleFIN Bridge, then choose Manage accounts.</p>
      ${missingLine}
    `;
  }
  const rows = mapping.rows.map((row) => generateMappingRow(row, mapping.options)).join("");
  return `
    ${firstRun ? '<h2 class="first-run-hero">Link your accounts</h2>' : ""}
    <form class="simplefin-mapping" data-testid="simplefin-mapping"
          hx-post="/api/live-connections/simplefin/link" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="find button[type='submit']">
      ${notices}
      <p>Check the account for each one — new ones are ready to create — or Skip it. Each sync brings in what your bank has that fi-fore doesn't already hold.</p>
      <table class="data-table import-table">
        <thead>
          <tr>
            <th>SimpleFIN account</th>
            <th>Institution</th>
            <th class="amount">Balance</th>
            <th>Account</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      ${missingLine}
      ${generateErrorSlot()}
      <div class="simplefin-actions">
        <button type="submit" class="btn btn-primary" data-testid="simplefin-link-and-sync">
          ${busyLabel("Link accounts and sync", "Syncing…")}
        </button>
        ${firstRun ? "" : generateMappingCancel()}
      </div>
    </form>
  `;
}

// Nothing is saved yet, so Cancel redraws the connected view (#712); its own hx-disabled-elt, as the form's finds no submit here.
function generateMappingCancel(): string {
  return `<button type="button" class="btn btn-secondary" data-testid="simplefin-mapping-cancel"
                hx-get="/api/live-connections/content" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="this">Cancel</button>`;
}

// Connecting happens on the Import hub, so this page only says there is nothing to manage yet.
function generateConnectEmptyState(): string {
  return renderEmptyState({ message: "No bank connected.", actionLabel: "Connect SimpleFIN", actionUrl: IMPORT_HUB_SYNC_URL });
}

function generateSimpleFinHeader(errorMessage?: string, usage?: SimpleFinRequestUsage, sample = false): string {
  return `
    <div class="simplefin-header">
      <h3>SimpleFIN</h3>
      <div class="simplefin-actions">
        ${generateSyncNowGroup("simplefin-sync-now", usage, sample)}
        ${sample ? "" : generateManageButton("simplefin-manage")}
        ${sample ? "" : generateDisconnectButton()}
      </div>
    </div>
    ${generateErrorSlot(errorMessage)}
  `;
}

function generateSyncNowButton(testId: string, usage: SimpleFinRequestUsage | undefined, sample = false): string {
  const describedBy = usage || sample ? ` aria-describedby="${REQUEST_COUNT_ID}"` : "";
  return `<button type="button" class="btn btn-primary" data-testid="${testId}"
                  hx-post="/api/live-connections/simplefin/sync" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="this"${describedBy}${usage?.hold || sample ? " disabled" : ""}>
            ${busyLabel("Sync now", "Syncing…")}
          </button>`;
}

function generateDisconnectButton(): string {
  return `<button type="button" class="btn btn-secondary" data-testid="simplefin-disconnect"
                hx-post="/api/live-connections/simplefin/disconnect" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="this"
                hx-confirm="${escapeHtml("Disconnect SimpleFIN? You'll need a new setup token to reconnect.")}">Disconnect</button>`;
}

function generateManageButton(testId: string): string {
  return `<button type="button" class="btn btn-secondary" data-testid="${testId}"
                hx-get="/api/live-connections/simplefin/accounts" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="this">
          ${busyLabel("Manage accounts", "Loading…")}
        </button>`;
}

export function generateSyncSummary(result: SimpleFinSyncResult, standalone = false, recurringCount = 0): string {
  if (result.skipped) {
    // A skip is fi-fore's choice, not SimpleFIN declining: saying otherwise hides who spent no request.
    return `
      <div class="alert alert-info" data-testid="simplefin-sync-skipped" role="status">
        Synced ${renderLocalAge(result.skipped.lastSyncedAt)}.
        fi-fore checks SimpleFIN ${SYNC_CADENCE_WORDS}, so there's nothing new yet.
      </div>
    `;
  }
  if (result.held) return generateHeldNote(result.held);
  // A failed account that imported nothing shows only its row's error; one that imported rows is counted with them.
  const synced = result.accounts.filter((account) => account.status === "connected" || account.imported > 0);
  const warnings = generateWarningsNote(result);
  const pendingNote = generatePendingNote(result);
  if (synced.length === 0) return warnings + pendingNote;
  const imported = result.accounts.reduce((sum, account) => sum + account.imported, 0);
  const categorized = result.accounts.reduce((sum, account) => sum + (account.categorized ?? 0), 0);
  const rules = categorized > 0 ? ` ${categorized} categorized by your rules.` : "";
  const filedByDefault = accountDefaultLine(result.accounts.reduce((sum, account) => sum + (account.filedByAccountDefault ?? 0), 0));
  const defaults = filedByDefault ? ` ${filedByDefault}` : "";
  const uncategorized = result.accounts.reduce((sum, account) => sum + (account.uncategorized ?? 0), 0);
  const noCategory = repeatMerchantsLine(uncategorized, importedSpan(result.accounts) ?? {}, standalone);
  const needs = noCategory ? ` ${noCategory}` : "";
  const backfilled = result.accounts.reduce((sum, account) => sum + (account.backfilled ?? 0), 0);
  // Backfilled rows are history, so they are named apart from the rows Needs Review will show (#1146).
  const history = backfilled > 0 ? ` Added ${plural(backfilled, "older transaction", "older transactions")} as history.` : "";
  const invalid = result.accounts.reduce((sum, account) => sum + account.invalid, 0);
  const unreadable = invalid > 0 ? ` ${unreadableRowsLine(invalid)}` : "";
  return `${warnings}
    <div class="alert alert-success" data-testid="simplefin-sync-result" role="status">Imported ${plural(imported, "transaction", "transactions")} across ${plural(synced.length, "account", "accounts")}.${history}${rules}${defaults}${needs}${unreadable}${generateCsvTwinsNote(result)}</div>${recurringLine(recurringCount, standalone)}${pendingNote}
  `;
}

// Only a page opened before the guard closed can send this sync.
function generateHeldNote(hold: SimpleFinHold): string {
  const why = hold.reason === "warning" ? "SimpleFIN sent a warning" : "it's at the request limit";
  return `
      <div class="alert alert-info" data-testid="simplefin-sync-held" role="status">
        fi-fore didn't ask SimpleFIN: ${why}. Sync now opens in ${hold.hours}h.
      </div>
    `;
}

// Shown as sent: guessing at Bridge's wording would hide what it said (#2440).
function generateWarningsNote(result: SimpleFinSyncResult): string {
  const warnings = result.warnings ?? [];
  if (warnings.length === 0) return "";
  const lead = warnings.length === 1 ? "SimpleFIN sent a warning:" : `SimpleFIN sent ${warnings.length} warnings:`;
  const quoted = warnings.map((w) => `<q>${escapeHtml(w)}</q>`).join(" ");
  return `
    <div class="alert alert-warning" data-testid="simplefin-sync-warnings" role="status">${lead} ${quoted}</div>`;
}

// Pending is neither an error nor imported: the adapter keeps it out so a charge isn't counted again once it posts (#742).
function generatePendingNote(result: SimpleFinSyncResult): string {
  const pending = result.accounts.filter((account) => (account.pendingCount ?? 0) > 0);
  const count = pending.reduce((sum, account) => sum + (account.pendingCount ?? 0), 0);
  if (count === 0) return "";
  const stale = pending.every((account) => account.pendingStale);
  const one = count === 1;
  const lead = `${plural(count, "charge is", "charges are")} pending at your bank`;
  const tail = stale
    ? " and still waiting to post."
    : `; ${one ? "it'll" : "they'll"} be imported once ${one ? "it posts" : "they post"}.`;
  return `
    <div class="alert alert-info" data-testid="simplefin-pending-note" role="status">${lead}${tail}</div>`;
}

// Nothing is merged or removed here, so the user decides what a matching pair is (#747).
function generateCsvTwinsNote(result: SimpleFinSyncResult): string {
  const matched = result.accounts.reduce((sum, account) => sum + (account.matchedCsv ?? 0), 0);
  if (matched === 0) return "";
  const url = result.window
    ? `/api/transactions?dateFrom=${encodeURIComponent(result.window.from)}&dateTo=${encodeURIComponent(result.window.to)}`
    : "/api/transactions";
  const sentence =
    matched === 1
      ? "1 synced transaction also matches a row you imported from CSV."
      : `${matched} synced transactions also match rows you imported from CSV.`;
  return ` ${sentence} <a href="${escapeHtml(url)}" hx-get="${escapeHtml(url)}" hx-target="#main" hx-push-url="true" data-testid="simplefin-sync-matched-csv">Check these for a double import.</a>`;
}

/** First run's way back from a failed step: the message, then the mapping again (links already saved stay selected). */
function generateFirstRunRetry(message = "Couldn't reach SimpleFIN. Try again.", help = ""): string {
  return `
    <h2 class="first-run-hero">Link your accounts</h2>
    <div class="alert alert-error" data-testid="first-run-retry-message">${escapeHtml(message)}</div>
    ${help}
    <button type="button" class="btn btn-secondary" data-testid="first-run-try-again"
            hx-get="/api/live-connections/simplefin/accounts" hx-target="${CONTENT_TARGET}" hx-swap="innerHTML" hx-disabled-elt="this">
      ${busyLabel("Try again", "Loading…")}
    </button>
  `;
}

export function generateErrorSlot(message?: string): string {
  const alert = message ? `<div class="alert alert-error">${escapeHtml(message)}</div>` : "";
  return `<div id="simplefin-error" data-testid="simplefin-error" aria-live="polite">${alert}</div>`;
}

export function busyLabel(idle: string, busy: string): string {
  return `<span class="when-idle">${escapeHtml(idle)}</span><span class="when-busy">${escapeHtml(busy)}</span>`;
}

function generateMappingRow(row: SimpleFinMappingRow, options: SimpleFinMappingOption[]): string {
  const id = escapeHtml(row.id);
  const name = escapeHtml(row.name);
  const accountOptions = options
    .map(
      (option) =>
        `<option value="${option.id}"${option.id === row.selectedAccountId ? " selected" : ""}>${escapeHtml(option.name)}</option>`,
    )
    .join("");
  const skipSelected = row.selectedAccountId === null && !row.newAccount ? " selected" : "";
  const newAccountSelected = row.newAccount ? " selected" : "";
  return `
    <tr data-testid="simplefin-map-row-${id}">
      <td>
        ${name}<input type="hidden" name="external_id" value="${id}">
        <input type="hidden" name="institution" value="${escapeHtml(row.institution ?? "")}">
      </td>
      <td>${row.institution ? escapeHtml(row.institution) : "—"}</td>
      <td class="amount">${row.balance === null ? "—" : formatMoney(row.balance)}</td>
      <td>
        <select name="account_id" aria-label="Account for ${name}" data-action="pick-account"
                data-testid="simplefin-map-select-${id}">
          <option value=""${skipSelected}>Skip</option>
          <option value="${NEW_ACCOUNT_OPTION}"${newAccountSelected}>New account</option>${accountOptions}
        </select>
        ${row.suggested ? `<span class="badge badge-suggested" data-testid="simplefin-suggested-${id}">suggested</span>` : ""}
        ${generateNewAccountFields(row)}
      </td>
    </tr>
  `;
}

// Always posted, hidden or not, so the positional form lists stay aligned; the controller shows them for New account.
function generateNewAccountFields(row: SimpleFinMappingRow): string {
  const id = escapeHtml(row.id);
  const name = escapeHtml(row.name);
  const typeOptions = Object.values(AccountType)
    .map((type) => `<option value="${type}"${type === row.guessedType ? " selected" : ""}>${getAccountTypeLabel(type)}</option>`)
    .join("");
  // A row that defaults to New account shows its fields on load, so nothing needs picking (#793).
  const hidden = row.newAccount ? "" : " hidden";
  return `<div class="simplefin-new-account" data-testid="simplefin-new-account-${id}"${hidden}>
          <input type="text" name="new_name" value="${name}" aria-label="New account name for ${name}"
                 data-testid="simplefin-new-name-${id}">
          <select name="new_type" aria-label="New account type for ${name}" data-testid="simplefin-new-type-${id}">${typeOptions}</select>
        </div>`;
}

function generateConnectionsTable(
  connections: BankLiveConnectionListing[],
  standalone: boolean,
  { balanceChecks = {}, historyRanges, now }: Pick<LiveConnectionsState, "balanceChecks" | "historyRanges" | "now">,
): string {
  // Unknown ranges show nothing rather than a false "No transactions yet".
  const historyOf = (accountId: number, complete: boolean) =>
    historyRanges ? renderHistoryRange(accountId, historyRanges[accountId], { now, standalone, complete }) : "";
  const rows = connections
    .map((connection) =>
      generateConnectionRow(connection, standalone, balanceChecks[connection.account_id], historyOf(connection.account_id, Boolean(connection.history_complete))),
    )
    .join("");

  return `
    <table class="data-table" data-testid="live-connections-table">
      <thead>
        <tr>
          <th>Account</th>
          <th>Status</th>
          <th>Last Synced</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

const SYNC_STATUS_BADGE_CLASS: Record<BankLiveConnectionSyncStatus, string> = {
  connected: "badge-active",
  disconnected: "badge-inactive",
  error: "badge-warning",
  needs_reauth: "badge-warning",
};

const SYNC_STATUS_LABEL: Record<BankLiveConnectionSyncStatus, string> = {
  connected: "connected",
  disconnected: "disconnected",
  error: "error",
  needs_reauth: "Needs re-login",
};

function generateReauthNotice(connection: BankLiveConnectionListing): string {
  const id = connection.account_id;
  const bank = connection.bank_name ?? connection.account_name;
  return `
    <div class="alert alert-warning" data-testid="connection-needs-reauth-${id}">
      <div>SimpleFIN can't reach ${escapeHtml(bank)}. Sign in again at SimpleFIN Bridge.</div>
      <a class="btn btn-secondary" href="${escapeHtml(resolveReconnectUrl(connection))}" target="_blank" rel="noopener noreferrer"
         aria-label="Reconnect ${escapeHtml(bank)} at SimpleFIN Bridge (opens in a new tab)" data-testid="simplefin-reconnect-${id}">Reconnect at SimpleFIN Bridge</a>
      <div class="reauth-detail">Sign in there, then choose Sync now.</div>
    </div>
  `;
}

function generateSyncError(connection: BankLiveConnectionListing, standalone: boolean): string {
  if (connection.sync_status === "needs_reauth") return generateReauthNotice(connection);
  if (connection.sync_status !== "error") return "";
  const id = connection.account_id;
  const problem = renderAccountProblem(connection);
  return `
    ${problem ? `<div class="connection-problem" data-testid="connection-error-${id}">${problem}</div>` : ""}
    <div class="connection-fallback" data-testid="sync-fallback-notice-${id}">SimpleFIN sync failed. You can still import this account's transactions by <a href="${importOptionUrl("csv", standalone)}">CSV</a>.</div>
  `;
}

/** A later failure keeps the last success's age, so the cell never overstates how current the data is. */
function generateLastSynced(connection: BankLiveConnectionListing): string {
  if (connection.last_synced_at) return renderLocalAge(connection.last_synced_at);
  if (connection.last_attempted_at) return `Failed ${renderLocalAge(connection.last_attempted_at)}`;
  return "Never";
}

function generateConnectionRow(connection: BankLiveConnectionListing, standalone: boolean, balanceCheck: BalanceCheck | undefined, historyRange: string): string {
  const id = connection.account_id;
  const accountLabel = connection.bank_name
    ? `${escapeHtml(connection.account_name)} <span class="text-muted">· ${escapeHtml(connection.bank_name)}</span>`
    : escapeHtml(connection.account_name);

  return `
    <tr id="live-connection-row-${id}" data-testid="live-connection-row-${id}">
      <td>${accountLabel}${historyRange}</td>
      <td>
        <span class="badge ${SYNC_STATUS_BADGE_CLASS[connection.sync_status]}" data-testid="connection-status-badge-${id}">
          ${escapeHtml(SYNC_STATUS_LABEL[connection.sync_status])}
        </span>
        ${generateSyncError(connection, standalone)}
        ${connection.sync_status === "connected" ? renderBalanceCheck(connection.account_id, balanceCheck) : ""}
      </td>
      <td data-testid="last-synced-${id}">
        ${generateLastSynced(connection)}
      </td>
      <td>
        <button
          type="button"
          class="btn btn-sm btn-secondary"
          hx-post="/api/live-connections/${id}/unlink"
          hx-target="${CONTENT_TARGET}"
          hx-swap="innerHTML"
          data-testid="unlink-connection-${id}"
        >Unlink</button>
      </td>
    </tr>
  `;
}

export function getLiveConnectionsStyles(): string {
  return `
    <style>
      .simplefin-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
      .simplefin-actions { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin-top: 0.75rem; }
      .simplefin-bank-missing, .simplefin-returned-id, .simplefin-returned-none { color: var(--text-muted); font-size: var(--text-sm); }
      .simplefin-returned-id { overflow-wrap: anywhere; }
      .simplefin-returned { margin: var(--space-2) 0 var(--space-4); }
      .simplefin-returned summary { cursor: pointer; }
      .simplefin-returned ul { margin: var(--space-1) 0; padding-left: var(--space-5); }
      .simplefin-returned-none { margin: var(--space-1) 0; }
      /* Same treatment as .form-hint, which is scoped to the import view rather than shared. */
      .sync-request-count { color: var(--text-muted); font-size: 0.8rem; }
      .sync-now-group { display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem; }
      .simplefin-manual-add { margin: var(--space-3) 0 0; color: var(--text-muted); font-size: var(--text-sm); }
      .simplefin-connect textarea { display: block; width: 100%; font-family: monospace; margin-top: 0.25rem; }
      .simplefin-mapping .badge { margin-left: 0.5rem; }
      .reauth-detail, .connection-fallback { color: var(--text-muted); font-size: 0.8rem; margin-top: 0.25rem; }
      .simplefin-new-token { margin: var(--space-4) 0; }
      .sync-review { margin: 0.75rem 0; }
      .simplefin-new-account:not([hidden]) { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.5rem; }
      [data-controller="live-connections"] .when-busy { display: none; }
      [data-controller="live-connections"] .htmx-request .when-busy { display: inline; }
      [data-controller="live-connections"] .htmx-request .when-idle { display: none; }
      .simplefin-heading h3 { margin: 0; }
      .simplefin-status-line { margin: var(--space-1) 0 0; color: var(--text-muted); font-size: var(--text-sm); }
      ${getHistoryRangeStyles()}
      ${getSimpleFinProblemStyles()}
    </style>
  `;
}
