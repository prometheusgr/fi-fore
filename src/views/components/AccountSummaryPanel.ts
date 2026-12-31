import { AccountType } from "../../models/Account";
import { AccountAttention, attentionLabel } from "../../utils/accountAttention";
import { ACCOUNT_KIND_LABELS } from "../../models/AccountsPage";
import {
  AccountSummary,
  AccountSummaryGroup,
  AccountSummaryGroupType,
  AccountSummaryRow,
  OwnedSummaryGroup,
  OwnedSummaryRow,
  SPENDING_GROUP_TYPES,
  WorthSummary,
} from "../../utils/accountSummary";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { escapeHtml, formatMoney } from "../BaseView";
import { AccountCardOptions, accountCardFactsId, getAccountCardStyles, renderAccountCard, renderSourceGlyph } from "./AccountCard";
import { updateActionLink } from "./AccountUpdateAction";
import { renderBankIcon } from "./BankIcon";
import { renderEmptyState } from "./EmptyState";

const BALANCE_BASIS = "Latest bank statement balance where one is imported, otherwise from transactions and the bank's starting balance, as of today";

const OWNED_BASIS = "What you own counts at the values you entered";

type SummaryIcon = AccountSummaryGroupType | "owned" | "networth";

const GROUP_ICONS: Record<SummaryIcon, string> = {
  [AccountType.CASH]: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  [AccountType.CREDIT]: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  loan: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  [AccountType.INVESTMENT]: '<path d="M3 20h18M6 16v-4M11 16V8M16 16v-6M20 4l-4 4"/>',
  owned: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2M16 7l3 3M18 5l2 2"/>',
  networth: '<path d="M12 3v18M7 21h10M3 7h18"/><path d="M3 7l-2 6a3 3 0 0 0 4 0zM21 7l-2 6a3 3 0 0 0 4 0z"/>',
};

const GROUP_LABELS: Record<AccountSummaryGroupType, string> = {
  [AccountType.CASH]: ACCOUNT_KIND_LABELS.cash,
  [AccountType.CREDIT]: ACCOUNT_KIND_LABELS.cards,
  loan: ACCOUNT_KIND_LABELS.loans,
  [AccountType.INVESTMENT]: ACCOUNT_KIND_LABELS.investment,
};

function groupLabel(type: AccountSummaryGroupType): string {
  return GROUP_LABELS[type];
}


function renderGroupIcon(type: SummaryIcon): string {
  return `<svg class="nav-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${GROUP_ICONS[type]}</svg>`;
}

// Balances stay in the text color; the flag beside the account carries any alarm.
function renderAmount(balance: number): string {
  return `<span class="account-summary-amount">${formatMoney(balance, { whole: true })}</span>`;
}

// U+FE0E keeps the warning sign a text glyph in the flag color, not an emoji.
const FLAG_GLYPHS: Record<AccountAttention["tone"], string> = { attention: "\u26a0\ufe0e", danger: "\u25cf" };

// The flag leads to the same action the card offers, so the sidebar and Home's Needs you agree; a held-back Sync leaves it a mark.
function renderFlag(row: AccountSummaryRow, options: ResolvedOptions): string {
  const { testId } = options;
  const attention = row.attention;
  if (!attention) return "";
  const action = updateActionLink(row.update.action, row.id, options.hoursUntilNextSync);
  const label = attentionLabel(row.name, attention, action.label);
  const glyph = `<span aria-hidden="true">${FLAG_GLYPHS[attention.tone]}</span>`;
  const common = `class="account-summary-flag is-${attention.tone}" data-testid="${testId}-flag-${row.id}"`;
  if (action.waitHours > 0) {
    const waiting = `${row.name}: ${attention.word.charAt(0).toLowerCase()}${attention.word.slice(1)}, ${action.label}`;
    return `<span ${common} role="img" aria-label="${escapeHtml(waiting)}" title="${escapeHtml(attention.word)}">${glyph}</span>`;
  }
  const url = escapeHtml(action.url);
  const importWindow = action.importWindowUrl ? ` data-import-window-url="${escapeHtml(action.importWindowUrl)}"` : "";
  return `<a href="${url}" ${common}${importWindow}
        aria-label="${escapeHtml(label)}" title="${escapeHtml(attention.word)}"
        hx-get="${url}" hx-target="#main" hx-swap="innerHTML" hx-push-url="true">${glyph}</a>`;
}

function renderFlagCount(group: AccountSummaryGroup, testId: string): string {
  const flagged = group.accounts.filter((row) => row.attention);
  if (flagged.length === 0) return "";
  const tone = flagged.every((row) => row.attention?.tone === "danger") ? "danger" : "attention";
  const words = flagged.length === 1 ? "1 account needs attention" : `${flagged.length} accounts need attention`;
  return `<span class="account-summary-count is-${tone}" data-testid="${testId}-count-${group.type}" role="img" aria-label="${words}" title="${words}"><span aria-hidden="true">${FLAG_GLYPHS[tone]}</span><span>${flagged.length}</span></span>`;
}

function renderRow(row: AccountSummaryRow, options: ResolvedOptions): string {
  const { testId, idPrefix } = options;
  const url = `/api/transactions?accountId=${row.id}`;
  const name = escapeHtml(row.name);
  const icon = renderBankIcon(row.update.bankName);
  return `<li class="account-summary-item" data-account-card-item><div class="account-summary-line">${renderFlag(row, options)}${renderSourceGlyph(row, testId, idPrefix)}<a href="${url}" class="account-summary-row" aria-describedby="${accountCardFactsId(row, idPrefix)}" data-testid="${testId}-row-${row.id}"
        hx-get="${url}" hx-target="#main" hx-swap="innerHTML" hx-push-url="true">${icon}<span class="account-summary-name">${name}</span>${renderAmount(row.balance)}</a></div>${renderAccountCard(row, testId, options)}</li>`;
}

function renderHeader(icon: SummaryIcon, label: string, total: number, flagCount = ""): string {
  return `${renderGroupIcon(icon)}<span class="account-summary-chevron" aria-hidden="true"></span><span class="account-summary-label nav-label">${escapeHtml(label)}</span>${flagCount}<span class="nav-label">${renderAmount(total)}</span>`;
}

function renderGroupHeader(group: AccountSummaryGroup, testId: string): string {
  return renderHeader(group.type, groupLabel(group.type), group.total, renderFlagCount(group, testId));
}

// Rows only: editing a thing is the Accounts page's job (#2736).
function renderOwnedRow(thing: OwnedSummaryRow, testId: string): string {
  const title = `${thing.name} ${formatMoney(thing.value)}, value as of ${formatMonthDisplay(thing.valueMonth)}`;
  return `<li class="account-summary-item"><div class="account-summary-line"><span class="account-summary-row is-static" data-testid="${testId}-owned-${thing.id}" title="${escapeHtml(title)}"><span class="account-summary-name">${escapeHtml(thing.name)}</span>${renderAmount(thing.value)}</span></div></li>`;
}

function renderOwnedGroup(owned: OwnedSummaryGroup, testId: string): string {
  const title = `Owned ${formatMoney(owned.total)} · ${OWNED_BASIS}`;
  return `<details class="account-summary-group" data-testid="${testId}-group-owned" data-group="owned">
        <summary class="account-summary-total" title="${escapeHtml(title)}">${renderHeader("owned", "Owned", owned.total)}</summary>
        <ul class="account-summary-rows">${owned.things.map((thing) => renderOwnedRow(thing, testId)).join("")}</ul>
      </details>`;
}

function renderNetWorth(worth: WorthSummary, testId: string): string {
  const title = `Net worth ${formatMoney(worth.netWorth)} · Own ${formatMoney(worth.own)} · Owe ${formatMoney(worth.owe)}`;
  // A no-break space keeps each word with its amount when a narrow sidebar wraps the line.
  const breakdown = `Own\u00a0${formatMoney(worth.own, { whole: true })} · Owe\u00a0${formatMoney(worth.owe, { whole: true })}`;
  return `<div class="account-summary-total account-summary-networth" data-testid="${testId}-networth" title="${escapeHtml(title)}">${renderHeader("networth", "Net worth", worth.netWorth)}</div>
      <p class="account-summary-breakdown" data-testid="${testId}-networth-breakdown">${breakdown}</p>`;
}

// Headings only for screen readers: the rule between the sections is the visible split (#2736).
function renderSection(name: string, heading: string, body: string, options: ResolvedOptions): string {
  const headingId = `${options.idPrefix}${options.testId}-${name}-heading`;
  return `<section class="account-summary-section" data-testid="${options.testId}-${name}" aria-labelledby="${headingId}"><h2 class="sr-only" id="${headingId}">${heading}</h2>${body}</section>`;
}

function renderSpending(summary: AccountSummary, options: ResolvedOptions): string {
  const groups = summary.groups.filter((group) => SPENDING_GROUP_TYPES.includes(group.type));
  return renderSection("spending", "Spending", groups.map((group) => renderGroup(group, options)).join(""), options);
}

function renderWorth(summary: AccountSummary, options: ResolvedOptions): string {
  if (!summary.worth) return "";
  const groupOf = (type: AccountSummaryGroupType) => summary.groups.find((group) => group.type === type);
  const investment = groupOf(AccountType.INVESTMENT);
  const loans = groupOf("loan");
  const body = [
    investment ? renderGroup(investment, options) : "",
    summary.owned ? renderOwnedGroup(summary.owned, options.testId) : "",
    loans ? renderGroup(loans, options) : "",
    renderNetWorth(summary.worth, options.testId),
  ].join("");
  return renderSection("worth", "Worth", body, options);
}

export interface AccountSummaryPanelOptions extends Partial<Omit<AccountCardOptions, "today">>, Pick<AccountCardOptions, "today"> {
  testId?: string;
  groupBasis?: Partial<Record<AccountSummaryGroupType, string>>;
}

type ResolvedOptions = Required<AccountSummaryPanelOptions>;

function renderGroup(group: AccountSummaryGroup, options: ResolvedOptions): string {
  const basis = options.groupBasis[group.type] ?? BALANCE_BASIS;
  const title = `${groupLabel(group.type)} ${formatMoney(group.total)} · ${basis}`;
  const testId = `${options.testId}-group-${group.type}`;
  if (group.accounts.length === 0) {
    return `<div class="account-summary-group" data-testid="${testId}" data-group="${group.type}" title="${escapeHtml(title)}">
        <div class="account-summary-total">${renderGroupHeader(group, options.testId)}</div>
      </div>`;
  }
  return `<details class="account-summary-group" data-testid="${testId}" data-group="${group.type}">
        <summary class="account-summary-total" title="${escapeHtml(title)}">${renderGroupHeader(group, options.testId)}</summary>
        <ul class="account-summary-rows">${group.accounts.map((row) => renderRow(row, options)).join("")}</ul>
      </details>`;
}

/** The sidebar's Spending totals (Cash, Cards) over its Worth totals (Investment, Owned, Loans) and net worth, each group expandable */
export function renderAccountSummaryPanel(summary: AccountSummary, options: AccountSummaryPanelOptions): string {
  const resolved: ResolvedOptions = {
    testId: options.testId ?? "account-summary",
    groupBasis: options.groupBasis ?? {},
    idPrefix: options.idPrefix ?? "",
    hoursUntilNextSync: options.hoursUntilNextSync ?? 0,
    now: options.now ?? new Date(),
    today: options.today,
  };
  const testId = resolved.testId;
  if (!summary.hasAccounts) {
    return `<div class="account-summary" data-testid="${testId}">${renderEmptyState({
      message: "Add your accounts to see balances here.",
      actionLabel: "Set up accounts",
      actionUrl: "/api/accounts",
      quiet: true,
    })}</div>`;
  }
  return `<div class="account-summary" data-testid="${testId}">
      ${renderSpending(summary, resolved)}${renderWorth(summary, resolved)}
    </div>`;
}

/** Styles for the sidebar account summary; part of the navigation styles */
export function getAccountSummaryStyles(): string {
  return `${getAccountCardStyles()}
      .nav-account-summary {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--border);
        font-size: 13px;
      }

      .account-summary-total {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 6px 12px;
        border-left: 3px solid transparent;
        color: var(--text);
        white-space: nowrap;
      }

      summary.account-summary-total {
        position: relative;
        cursor: pointer;
      }

      .account-summary-chevron {
        flex: none;
        width: 6px;
        height: 6px;
        margin: 0 -4px 0 -6px;
      }

      summary .account-summary-chevron {
        border-right: 1.5px solid var(--text-muted);
        border-bottom: 1.5px solid var(--text-muted);
        transform: rotate(-45deg);
        transition: transform 0.2s ease;
      }

      .account-summary-group[open] > summary .account-summary-chevron {
        transform: rotate(45deg);
      }

      summary.account-summary-total::-webkit-details-marker {
        display: none;
      }

      summary.account-summary-total:hover {
        background: var(--border);
      }

      summary.account-summary-total:focus-visible,
      .account-summary-row:focus-visible,
      .account-summary-flag:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
      }

      .account-summary-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .account-summary-count {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: -6px;
        font-size: 12px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }

      .account-summary-group[open] .account-summary-count {
        display: none;
      }

      .account-summary-total > :last-child {
        margin-left: auto;
      }

      .account-summary-flag,
      .account-summary-count.is-attention {
        color: var(--attention);
      }

      .account-summary-flag.is-danger,
      .account-summary-count.is-danger {
        color: var(--danger);
      }

      .account-summary-amount {
        margin-left: auto;
        font-variant-numeric: tabular-nums;
        text-align: right;
        color: var(--text);
      }

      .account-summary-rows {
        list-style: none;
        margin: 0 0 4px;
        padding: 0;
      }

      /* The flag and glyph span the row's line, not the card that opens under it on a phone. */
      .account-summary-line {
        position: relative;
      }

      /* The flag sits in the row's gutter left of the name, its own link beside the row's. */
      .account-summary-flag {
        position: absolute;
        z-index: 1;
        top: 0;
        bottom: 0;
        left: 0;
        width: var(--account-summary-gutter, 15px);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        text-decoration: none;
      }

      .account-summary-row {
        display: flex;
        align-items: baseline;
        gap: 8px;
        /* 12px plus the header's 3px border: the source glyph starts under the group icon, the name after it. */
        padding: 4px 12px 4px calc(var(--account-summary-gutter, 15px) + var(--account-summary-glyph, 20px) + 4px);
        color: var(--text);
        text-decoration: none;
      }

      a.account-summary-row:hover {
        background: var(--border);
      }

      .account-summary-section + .account-summary-section,
      .account-summary-networth {
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px solid var(--border);
      }

      .account-summary-networth .account-summary-label,
      .account-summary-networth .account-summary-amount {
        font-weight: 600;
      }

      .account-summary-breakdown {
        margin: 0 0 4px;
        padding: 0 12px 0 calc(var(--account-summary-gutter, 15px) + var(--account-summary-glyph, 20px) + 4px);
        font-size: 12px;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        white-space: normal;
      }

      .bank-icon {
        flex: none;
        border-radius: 4px;
        vertical-align: middle;
      }

      .account-card .bank-icon {
        width: 16px;
        height: 16px;
      }

      .account-summary-name {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-size: 14px;
      }

      .account-summary-row .account-summary-amount {
        flex: none;
      }

      .nav-account-summary .page-empty-state {
        padding: 8px 12px;
        text-align: left;
      }

      .nav-account-summary .page-empty-state p {
        margin: 0 0 8px;
      }

      /* A phone needs a thumb-sized flag; the names give up the alignment under the icon. */
      @media (max-width: 767.98px) {
        .nav-more-menu .account-summary {
          --account-summary-gutter: 44px;
        }
      }

  `;
}
