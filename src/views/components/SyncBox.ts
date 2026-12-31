import { escapeHtml } from "../BaseView";
import { renderLocalAge } from "./LocalDate";
import type { BankSync, SyncStatus } from "../../services/CheckInService";

const IMPORT_URL = "/api/import";

const BANK_ICON = '<path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/>';
const SYNC_ICON = '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>';

export interface SyncBoxOptions {
  /** The phone's More menu holds a second copy; its ids must not repeat the sidebar's. */
  idPrefix?: string;
}

function icon(paths: string, className: string, size: number): string {
  return `<svg class="${className}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
}

// Every linked bank syncs through SimpleFIN, so the box names it rather than counting banks (#2475).
function headline(status: SyncStatus): string {
  if (status.banks.length === 0) {
    return status.lastImportedAt ? `Imported ${renderLocalAge(status.lastImportedAt)}` : "No transactions yet";
  }
  if (status.currentSyncedAt) return `SimpleFIN synced ${renderLocalAge(status.currentSyncedAt)}`;
  if (status.lastSyncedAt) return `SimpleFIN last synced ${renderLocalAge(status.lastSyncedAt)}`;
  return status.lastSyncFailed ? "SimpleFIN sync failed" : "SimpleFIN hasn't synced yet";
}

// Two logins at one bank share a name; the first account (and how many more) says which is which.
function bankLabel(bank: BankSync, banks: BankSync[]): string {
  const key = bank.name.trim().toLowerCase();
  const twins = banks.filter((other) => other.name.trim().toLowerCase() === key).length;
  const accounts = bank.accountNames ?? [];
  if (twins < 2 || accounts.length === 0) return escapeHtml(bank.name);
  const more = accounts.length > 1 ? ` and ${accounts.length - 1} more` : "";
  return `${escapeHtml(bank.name)} (${escapeHtml(accounts[0])}${more})`;
}

// Import shows what SimpleFIN reported and the link that fixes it.
const SEE_WHY = `<a href="${IMPORT_URL}" hx-get="${IMPORT_URL}" hx-target="#main" hx-push-url="true" data-testid="sync-box-see-why">See why</a>`;

function behindLine(bank: BankSync, label: string): string {
  if (bank.failed) return `${label}: SimpleFIN sync failed · ${SEE_WHY}`;
  return bank.lastSyncedAt ? `${label}: SimpleFIN synced ${renderLocalAge(bank.lastSyncedAt)}` : `${label}: SimpleFIN hasn't synced it yet`;
}

function bankLine(bank: BankSync, banks: BankSync[]): string {
  const label = bankLabel(bank, banks);
  if (bank.stale) return `<li class="sync-box-behind" data-testid="sync-box-behind">${behindLine(bank, label)}</li>`;
  const what = bank.lastSyncedAt ? "an account SimpleFIN hasn't synced yet" : "SimpleFIN hasn't synced it yet";
  return `<li class="sync-box-pending" data-testid="sync-box-pending">${label}: ${what}</li>`;
}

function renderBankLines(banks: BankSync[]): string {
  const lines = banks.filter((bank) => bank.stale || bank.pending);
  if (lines.length === 0) return "";
  return `<ul class="sync-box-behind-list">${lines.map((bank) => bankLine(bank, banks)).join("")}</ul>`;
}

// Today's refresh flow (#502): the import page, or the desktop import window via sync-box-controller.js.
function renderAction(status: SyncStatus, statusId: string, reasonId: string): string {
  const label = status.banks.length > 0 ? "Sync now" : "Import";
  const waiting = status.banks.length > 0 && status.hoursUntilNextSync > 0;
  const describedBy = waiting ? `${statusId} ${reasonId}` : statusId;
  const reason = `Next SimpleFIN sync in ${status.hoursUntilNextSync}h`;
  const disabled = waiting ? " disabled" : "";
  const title = waiting ? `${label} · ${reason}` : label;
  const hxNav = status.banks.length === 0 ? ` hx-get="${IMPORT_URL}" hx-target="#main" hx-swap="innerHTML" hx-push-url="true"` : "";
  const button = `<button type="button" class="btn btn-primary sync-box-action" data-action="sync-now" data-testid="sync-now" title="${title}" aria-describedby="${describedBy}"${hxNav}${disabled}>${icon(SYNC_ICON, "sync-box-action-icon", 16)}<span class="nav-label sync-box-label">${label}</span></button>`;
  if (!waiting) return button;
  return `${button}<p class="sync-box-reason" id="${reasonId}" data-testid="sync-now-disabled-reason">${reason}</p>`;
}

/** The sidebar's last word under the balances: how fresh the bank data is, and Sync now */
export function renderSyncBox(status: SyncStatus, options: SyncBoxOptions = {}): string {
  const prefix = options.idPrefix ?? "";
  const statusId = `${prefix}sync-box-status`;
  const reasonId = `${prefix}sync-now-disabled-reason`;
  const behind = status.banks.some((bank) => bank.stale);
  const synced = status.banks.length > 0;
  const failedWords = synced ? "Couldn't refresh from SimpleFIN." : "Couldn't refresh from your bank.";
  return `<div class="sync-box${behind ? " is-behind" : ""}" data-testid="sync-box" data-controller="sync-box" data-state="ready" role="group" aria-label="${synced ? "SimpleFIN sync" : "Bank import"}">
      <div class="sync-box-status" id="${statusId}">
        <span class="sync-box-headline" data-testid="sync-box-headline">${icon(BANK_ICON, "sync-box-icon", 14)}<span>${headline(status)}</span></span>
        ${renderBankLines(status.banks)}
      </div>
      ${renderAction(status, statusId, reasonId)}
      <p class="sync-box-running" data-sync-panel="running" role="status" hidden>Syncing…</p>
      <div class="sync-box-done" data-sync-panel="done" data-testid="sync-result" hidden>
        <span class="sync-box-done-text" data-testid="sync-result-text"></span>
        <a href="${IMPORT_URL}" hx-get="${IMPORT_URL}" hx-target="#main" hx-push-url="true" data-testid="sync-result-details-link" class="sync-box-details-link">Details</a>
      </div>
      <div data-sync-panel="failed" hidden>
        <div class="alert alert-error sync-box-alert" role="alert">
          ${failedWords} Your data is unchanged.
          <button type="button" class="btn btn-secondary btn-sm" data-action="sync-now" data-testid="sync-now-retry">Retry</button>
        </div>
      </div>
    </div>`;
}

/** Styles for the sync box; part of the navigation styles */
export function getSyncBoxStyles(): string {
  return `
      .sync-box {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin: 8px 12px 0;
        padding: 10px;
        border-radius: 10px;
        background: var(--page-bg);
        font-size: 12px;
        color: var(--text-muted);
      }

      .sync-box-status {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .sync-box-headline {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-weight: 600;
        color: var(--text);
      }

      .sync-box-icon {
        flex: none;
      }

      .sync-box-behind-list {
        list-style: none;
        margin: 0;
        padding: 0;
      }

      .sync-box-behind {
        color: var(--attention);
        font-weight: 600;
      }

      .sync-box-pending {
        color: var(--text-muted);
      }

      .sync-box-behind a {
        color: inherit;
      }

      .sync-box-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        width: 100%;
        min-height: 40px;
        font-size: 14px;
      }

      .sync-box[data-state="running"] .sync-box-action-icon {
        animation: sync-box-spin 1s linear infinite;
      }

      @keyframes sync-box-spin {
        to { transform: rotate(360deg); }
      }

      @media (prefers-reduced-motion: reduce) {
        .sync-box[data-state="running"] .sync-box-action-icon {
          animation: none;
        }
      }

      .sync-box-done {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12px;
        color: var(--text-muted);
      }

      .sync-box-done-text {
        font-weight: 600;
        color: var(--success-color);
      }

      .sync-box-details-link {
        white-space: nowrap;
      }

      .sync-box-reason,
      .sync-box-running {
        margin: 0;
        font-size: 12px;
        color: var(--text-muted);
      }

      .sync-box-alert {
        margin: 0;
        font-size: 12px;
      }

  `;
}
