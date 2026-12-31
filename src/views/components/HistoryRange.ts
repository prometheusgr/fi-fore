import { formatMonthDisplay, toLocalDateString } from "../../utils/dateUtils";
import type { HistoryRange } from "../../services/TransactionService";
import { importOptionUrl } from "../ImportHubView";
import { escapeHtml } from "../BaseView";

export interface HistoryRangeOptions {
  now?: Date;
  standalone?: boolean;
  /** The bank has no older history (#1146), so only a CSV goes further back. */
  complete?: boolean;
}

/** The CSV import opened for one account's older history (#1113). */
export function addHistoryUrl(accountId: number, standalone = false): string {
  return `${importOptionUrl("csv", standalone)}&account=${accountId}`;
}

// A row this month means the account is current; naming the month would read as stale.
function latestLabel(latest: string, now: Date): string {
  const month = latest.slice(0, 7);
  return month >= toLocalDateString(now).slice(0, 7) ? "today" : formatMonthDisplay(month);
}

/** "History: Mar 2026 → today" with Add older history, or "No transactions yet". */
export function renderHistoryRange(
  accountId: number,
  range: HistoryRange | undefined,
  { now = new Date(), standalone = false, complete = false }: HistoryRangeOptions = {},
): string {
  const testId = `account-history-range-${accountId}`;
  if (!range) {
    return `<div class="account-history text-muted" data-testid="${testId}">No transactions yet</div>`;
  }
  const earliest = formatMonthDisplay(range.earliest.slice(0, 7));
  const label = complete
    ? `History complete · earliest ${earliest} ·`
    : `History: ${earliest} → ${latestLabel(range.latest, now)}`;
  const url = escapeHtml(addHistoryUrl(accountId, standalone));
  return `<div class="account-history" data-testid="${testId}">
      <span class="text-muted">${escapeHtml(label)}</span>
      <a class="btn btn-sm btn-secondary" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="account-add-history-${accountId}">${complete ? "Older? Import a CSV" : "Add older history"}</a>
    </div>`;
}

export function getHistoryRangeStyles(): string {
  return `
      .account-history { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: baseline; font-size: 0.8rem; margin-top: 0.25rem; }
  `;
}
