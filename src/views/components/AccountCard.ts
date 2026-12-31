import { type AccountAttention, REAUTH_WORD } from "../../utils/accountAttention";
import type { AccountSummaryRow } from "../../utils/accountSummary";
import type { UpdateSource } from "../../models/AccountUpdate";
import { updateActionLabel, updateSourceWord } from "../../utils/accountUpdate";
import { formatShortDate } from "../../utils/dateUtils";
import { escapeHtml, formatMoney } from "../BaseView";
import { type UpdateActionLink, updateActionLink } from "./AccountUpdateAction";
import { renderBankIcon } from "./BankIcon";
import { renderLocalAge } from "./LocalDate";

export interface AccountCardOptions {
  // The phone's More menu holds a second copy; its ids must not repeat the sidebar's.
  idPrefix: string;
  hoursUntilNextSync: number;
  // The render time: a waiting Sync carries the moment its window opens.
  now: Date;
  // The household's YYYY-MM-DD: a day from another year shows its year.
  today: string;
}

const SOURCE_GLYPHS: Record<UpdateSource, string> = {
  sync: '<path d="M21 12a9 9 0 0 1-15 6.7L3 16M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M3 21v-5h5"/>',
  csv: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 15h6"/>',
  "bank-site": '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
};

// U+FE0E keeps the warning sign a text glyph in the flag color, not an emoji.
const ALARM_GLYPH = "⚠︎";

function glyph(source: UpdateSource): string {
  return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SOURCE_GLYPHS[source]}</svg>`;
}

export function accountCardId(row: AccountSummaryRow, idPrefix: string): string {
  return `${idPrefix}account-card-${row.id}`;
}

/** The glyph after the flag gutter: the source in a word, and on a tap the card */
export function renderSourceGlyph(row: AccountSummaryRow, testId: string, idPrefix: string): string {
  const word = escapeHtml(updateSourceWord(row.update));
  return `<button type="button" class="account-summary-source" data-action="open-account-card" data-testid="${testId}-source-${row.id}"
        title="${word}" aria-label="${escapeHtml(row.name)}: ${word}" aria-expanded="false" aria-controls="${accountCardId(row, idPrefix)}">${glyph(row.update.source)}</button>`;
}

// Calendar days carry no zone: shown as stored, with the year when it isn't the household's.
function calendarDay(value: string, today: string): string {
  const day = value.slice(0, 10);
  const short = formatShortDate(day);
  return day.slice(0, 4) === today.slice(0, 4) ? short : `${short}, ${day.slice(0, 4)}`;
}

function sourceLine(row: AccountSummaryRow): string {
  const word = updateSourceWord(row.update);
  const icon = renderBankIcon(row.update.bankName);
  const text = row.update.bankName ? `${word} · ${row.update.bankName}` : word;
  return `<p class="account-card-line">${icon}${glyph(row.update.source)}<span>${escapeHtml(text)}</span></p>`;
}

function isStale(attention: AccountAttention | null): boolean {
  return attention?.reason === "old" || attention?.reason === "never";
}

function lastUpdateLine(row: AccountSummaryRow): string {
  const stale = isStale(row.attention);
  const tone = stale ? " is-attention" : "";
  const mark = stale ? `<span aria-hidden="true">${ALARM_GLYPH}</span>` : "";
  const word = escapeHtml(updateSourceWord(row.update));
  const verb = row.source ? `${word} synced` : "Last imported";
  const never = row.update.source === "sync" ? `${word} hasn't synced yet` : "Never imported";
  const text = row.lastPulledAt ? `${verb} ${renderLocalAge(row.lastPulledAt)}` : never;
  return `<p class="account-card-line${tone}">${mark}<span>${text}</span></p>`;
}

// Stale data speaks through the last-update line; a sign-in or a balance below zero gets its own.
function alarmLines(attention: AccountAttention | null): string {
  if (!attention) return "";
  const lines: string[] = [];
  if (attention.reason === "reauth") lines.push(`<p class="account-card-line is-attention"><span aria-hidden="true">${ALARM_GLYPH}</span><span>${REAUTH_WORD}</span></p>`);
  if (attention.belowZero) {
    lines.push('<p class="account-card-line is-danger"><span aria-hidden="true">●</span><span>Below zero</span></p>');
  }
  return lines.join("");
}

function factLines(row: AccountSummaryRow, today: string): string {
  const basis = row.statementDate ? `bank statement of ${calendarDay(row.statementDate, today)}` : "from transactions";
  const newest = row.lastTransactionDate ? `Newest transaction ${calendarDay(row.lastTransactionDate, today)}` : "No transactions yet";
  return `<p class="account-card-line">${escapeHtml(newest)}</p>
        <p class="account-card-line">Balance ${formatMoney(row.balance)} · ${escapeHtml(basis)}</p>`;
}

const HOUR_MS = 60 * 60 * 1000;

function importWindowAttr(link: UpdateActionLink): string {
  return link.importWindowUrl ? ` data-import-window-url="${escapeHtml(link.importWindowUrl)}"` : "";
}

function actionAnchor(link: UpdateActionLink, actionId: string, extra = ""): string {
  const href = escapeHtml(link.url);
  return `<a href="${href}" class="btn btn-secondary btn-sm" data-testid="${actionId}" data-action="account-card-action"${importWindowAttr(link)}${extra}
        hx-get="${href}" hx-target="#main" hx-swap="innerHTML" hx-push-url="true">${escapeHtml(link.label)}</a>`;
}

// The ready link waits hidden beside the disabled button: the controller swaps them when the request guard opens under an open sidebar (#2441).
function renderWaitingSync(row: AccountSummaryRow, actionId: string, link: UpdateActionLink, options: AccountCardOptions): string {
  const reasonId = `${accountCardId(row, options.idPrefix)}-reason`;
  const readyAt = options.now.getTime() + link.waitHours * HOUR_MS;
  const ready = actionAnchor({ ...link, label: updateActionLabel("sync") }, `${actionId}-ready`, " data-sync-ready hidden");
  return `<div class="account-card-sync" data-sync-ready-at="${readyAt}">
        <button type="button" class="btn btn-secondary btn-sm" data-testid="${actionId}" data-sync-wait disabled aria-describedby="${reasonId}">${link.label}</button>
        ${ready}
        <p class="account-card-reason" id="${reasonId}" data-sync-wait data-testid="${actionId}-disabled-reason">${escapeHtml(`Held so ${updateSourceWord(row.update)} doesn't disable the token`)}</p>
        </div>`;
}

function renderAction(row: AccountSummaryRow, testId: string, options: AccountCardOptions): string {
  const link = updateActionLink(row.update.action, row.id, options.hoursUntilNextSync);
  const actionId = `${testId}-card-action-${row.id}`;
  return link.waitHours > 0 ? renderWaitingSync(row, actionId, link, options) : actionAnchor(link, actionId);
}

// The row link is described by everything but the name it already says.
export function accountCardFactsId(row: AccountSummaryRow, idPrefix: string): string {
  return `${accountCardId(row, idPrefix)}-facts`;
}

/** The card a row opens on hover, focus or a tap: where the account's data comes from, how fresh it is, and the one action that updates it */
export function renderAccountCard(row: AccountSummaryRow, testId: string, options: AccountCardOptions): string {
  const name = escapeHtml(row.name);
  return `<div class="account-card" id="${accountCardId(row, options.idPrefix)}" data-testid="${testId}-card-${row.id}" role="group" aria-label="${name}" hidden>
        <p class="account-card-name">${name}</p>
        <div class="account-card-facts" id="${accountCardFactsId(row, options.idPrefix)}">
        ${sourceLine(row)}
        ${alarmLines(row.attention)}
        ${lastUpdateLine(row)}
        ${factLines(row, options.today)}
        <div class="account-card-actions">${renderAction(row, testId, options)}</div>
        </div>
      </div>`;
}

/** Styles for the source glyph and the account card; part of the account summary styles */
export function getAccountCardStyles(): string {
  return `
      .account-summary-source {
        position: absolute;
        z-index: 1;
        top: 0;
        bottom: 0;
        left: var(--account-summary-gutter, 15px);
        width: var(--account-summary-glyph, 20px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 0;
        background: none;
        color: var(--text-muted);
        cursor: pointer;
      }

      .account-summary-source:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
      }

      .account-card {
        width: 290px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 14px;
        border-radius: 12px;
        background: var(--card-bg);
        box-shadow: var(--box-shadow);
        font-size: 13px;
        color: var(--text);
        white-space: normal;
      }

      .account-card[hidden] {
        display: none;
      }

      .account-card-facts {
        display: contents;
      }

      .nav-account-summary .account-card {
        position: fixed;
      }

      .nav-account-summary:has(.account-card:not([hidden])) {
        z-index: 900;
      }

      .account-card p {
        margin: 0;
      }

      .account-card-name {
        font-size: 14px;
        font-weight: 700;
        overflow-wrap: anywhere;
      }

      .account-card-line {
        display: flex;
        align-items: center;
        gap: 8px;
        color: var(--text-muted);
      }

      .account-card-line > svg {
        flex: none;
      }

      .account-card-line.is-attention {
        color: var(--attention);
      }

      .account-card-line.is-danger {
        color: var(--danger);
      }

      .account-card-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin-top: 4px;
      }

      .account-card .btn[hidden] {
        display: none;
      }

      .account-card-sync {
        display: contents;
      }

      .account-card-reason {
        font-size: 12px;
        color: var(--text-muted);
      }

      @media (max-width: 767.98px) {
        .nav-more-menu .account-summary {
          --account-summary-glyph: 44px;
        }

        .nav-more-menu .account-card {
          width: auto;
          margin: 0 12px 8px;
          box-shadow: none;
          border: 1px solid var(--border-color);
        }
      }
  `;
}
