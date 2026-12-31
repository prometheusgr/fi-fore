/** The Transactions page's compact shared row: Days' status as a tag, one filled button where there is work, the rest under ⋯ (#2428) */

import type { TransactionWithMatch } from "../../models/Reconciliation";
import type { TransactionStatus } from "../../models/TransactionStatus";
import type { TransactionLabels } from "../../models/Label";
import { escapeHtml, formatDate, formatMoney, getAmountClass } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { bankFacts, bucketChip, categoryChip, chip, renderRow, type RowParts } from "./TransactionRow";
import { renderRowMenu, rowMenuItem } from "./RowMenu";
import { renderRowSelect } from "./BulkLabelBar";
import { renderRowIcon } from "./RowIcons";
import { renderLabelChips, renderTransactionLabels } from "./Labels";
import { confirmMatchButton, createPlanItem, dismissTransferItem, findMatchItem, findMatchPrimary, markAsTransferItem, markReviewedItem, pairTransferButton } from "../reconciliation/shared/ReviewRowActions";

export interface TransactionsPageRow {
  transaction: TransactionWithMatch;
  status?: TransactionStatus;
  labels: TransactionLabels;
  highlighted?: boolean;
  /** Where the description leads, as the Label report links each row into Transactions (#1143) */
  href?: string;
}

type Tone = "good" | "info" | "attention" | "neutral";

interface RowWork {
  tag: string;
  tone: Tone;
  primary: string;
  items: string[];
}

// A transfer's other leg: the list narrowed to its day, the leg marked there.
function otherLegLink(status: Extract<TransactionStatus, { kind: "transfer" }>): string {
  const account = escapeHtml(status.otherAccount);
  if (!status.otherLeg) return account;
  const { id, date } = status.otherLeg;
  const href = escapeHtml(`/api/transactions?dateFrom=${date}&dateTo=${date}&highlight=${id}`);
  return `<a href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true" data-testid="txn-row-other-leg">${account}</a>`;
}

function unmatchItem(matchId: number, plan: string): string {
  return rowMenuItem(`data-action="remove-match" data-testid="row-unmatch" data-match-id="${matchId}"`, `${renderRowIcon("close")} Unmatch from ${escapeHtml(plan)}`);
}

function unmarkTransferItem(t: TransactionWithMatch): string {
  return rowMenuItem(`data-action="unmark-transfer" data-testid="transfer-unmark" data-transaction-id="${t.transaction_id}"`, `${renderRowIcon("close")} Unmark transfer`);
}

function returnItem(t: TransactionWithMatch, month: string): string {
  return rowMenuItem(
    `data-action="unmark-reviewed" data-testid="row-return" data-transaction-id="${t.transaction_id}" data-month="${escapeHtml(month)}"`,
    `${renderRowIcon("clock")} Return to Needs Review`,
  );
}

function openWork(t: TransactionWithMatch, month: string): string[] {
  return [createPlanItem(t), markAsTransferItem(t), markReviewedItem(t, month)];
}

function settledWork(status: TransactionStatus, t: TransactionWithMatch, month: string): RowWork | undefined {
  switch (status.kind) {
    case "matched":
      return { tag: `Matched: ${escapeHtml(status.plan)}`, tone: "good", primary: "", items: [unmatchItem(status.matchId, status.plan)] };
    case "budget":
      return { tag: `In the ${escapeHtml(status.budget)} budget`, tone: "good", primary: "", items: [] };
    case "transfer":
      return { tag: `Transfer ${status.direction} ${otherLegLink(status)}`, tone: "info", primary: "", items: [unmarkTransferItem(t)] };
    case "not-in-plan":
      return status.reviewed && !status.skipsReview
        ? { tag: "Not in the plan", tone: "neutral", primary: "", items: [returnItem(t, month)] }
        : { tag: "Not in the plan", tone: "neutral", primary: "", items: [findMatchItem(t, month), createPlanItem(t)] };
    default:
      return undefined;
  }
}

function reviewWork(status: TransactionStatus, t: TransactionWithMatch, month: string): RowWork {
  switch (status.kind) {
    case "suggested": {
      const confirm = { forecastId: status.forecastId, delayedFrom: status.delayedFrom, transactionId: t.transaction_id, month, suggested: false };
      return { tag: `Match suggested: ${escapeHtml(status.plan)}`, tone: "attention", primary: confirmMatchButton(confirm, "Accept"), items: [findMatchItem(t, month), ...openWork(t, month)] };
    }
    case "transfer-suggested":
      return {
        tag: `Looks like a transfer ${status.direction} ${escapeHtml(status.otherAccount)}`,
        tone: "attention",
        primary: pairTransferButton(status),
        items: [dismissTransferItem(status), findMatchItem(t, month), createPlanItem(t), markReviewedItem(t, month)],
      };
    default:
      return { tag: "Needs review", tone: "attention", primary: findMatchPrimary(t, month), items: openWork(t, month) };
  }
}

function labelsItem(t: TransactionWithMatch): string {
  return rowMenuItem(`data-action="row-edit-labels" data-testid="row-edit-labels" data-transaction-id="${t.transaction_id}"`, `${renderRowIcon("tag")} Edit labels`);
}

function deleteItem(t: TransactionWithMatch): string {
  return rowMenuItem(
    `data-action="row-delete" data-testid="row-delete" data-transaction-id="${t.transaction_id}" data-description="${escapeHtml(t.description)}" data-date="${escapeHtml(formatDate(t.date))}"`,
    `${renderRowIcon("ban")} Delete`,
  );
}

// A tag cut short on one line still reads whole on hover.
function statusTag(work: RowWork | undefined): string {
  if (!work) return "";
  const words = work.tag.replace(/<[^>]+>/g, "");
  return `<span class="txn-row-tag is-${work.tone}" data-testid="txn-row-status" title="${words}">${work.tag}</span>`;
}

function rowActions(work: RowWork | undefined, t: TransactionWithMatch): string {
  const items = [...(work?.items ?? []), labelsItem(t), deleteItem(t)];
  const menu = renderRowMenu(items, { html: "⋯", label: `Other actions for ${t.description}`, className: "txn-row-more" });
  return (work?.primary ?? "") + menu;
}

function rowWork(status: TransactionStatus | undefined, t: TransactionWithMatch, month: string): RowWork | undefined {
  if (!status) return undefined;
  return settledWork(status, t, month) ?? reviewWork(status, t, month);
}

function descriptionText(description: string, href: string | undefined): string {
  const text = escapeHtml(description);
  if (!href) return `<span class="txn-row-desc-text" title="${text}">${text}</span>`;
  const url = escapeHtml(href);
  return `<a class="txn-row-desc-text" title="${text}" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="txn-row-desc-link">${text}</a>`;
}

function baseParts(row: TransactionsPageRow, work: RowWork | undefined): Pick<RowParts, "kind" | "idAttributes" | "options" | "category" | "bucket" | "bucketColor" | "desc" | "amount" | "state"> {
  const t = row.transaction;
  return {
    kind: "bank",
    idAttributes: `data-transaction-id="${t.transaction_id}"`,
    options: { surface: "transactions", month: t.date.slice(0, 7) },
    category: t.category,
    bucket: t.effective_rule_category_name,
    bucketColor: t.effective_rule_category_color,
    desc: `${descriptionText(t.description, row.href)}${statusTag(work)}`,
    amount: `<span class="txn-row-amount ${getAmountClass(t.amount)}">${formatMoney(t.amount)}</span>`,
    state: "",
  };
}

export function renderTransactionsPageRow(row: TransactionsPageRow): string {
  const t = row.transaction;
  const work = rowWork(row.status, t, t.date.slice(0, 7));
  return renderRow({
    ...baseParts(row, work),
    attributes: row.highlighted ? ` data-highlighted="true" tabindex="-1"` : "",
    // The compact row names the account alone; its type is one more word on a short line.
    facts: bankFacts({ ...t, account_type: undefined }, false, true),
    actions: rowActions(work, t),
    gutter: renderRowSelect(t.description),
    after: renderTransactionLabels({ id: t.transaction_id, description: t.description }, row.labels),
  });
}

function glanceLabels(labels: TransactionLabels): string {
  if (labels.labels.length === 0) return "";
  return `<div class="transaction-labels"><span class="transaction-labels-chips">${renderLabelChips(labels.labels)}</span></div>`;
}

/** The same row read at a glance, as an account's page lists its latest (#2470): the account goes unsaid, and edits and actions live on Transactions */
export function renderTransactionsPageGlanceRow(row: TransactionsPageRow): string {
  const t = row.transaction;
  const work = rowWork(row.status, t, t.date.slice(0, 7));
  const facts = [chip("date", "Date", escapeHtml(formatShortDate(t.date)), "calendar"), categoryChip(t, false), bucketChip(t, false, false)].join("");
  return renderRow({ ...baseParts(row, work), facts, actions: "", after: glanceLabels(row.labels) });
}

const ROW = `.txn-row[data-surface="transactions"]`;

/** The quiet ⋯ and the state tag, shared by Transactions and Plan items' compact rows */
export function getCompactRowStyles(): string {
  return `
    .txn-row-more {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: var(--target-min);
      min-height: var(--target-min);
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--text-muted);
      font-size: 1.25rem;
      line-height: 1;
      cursor: pointer;
    }
    .txn-row-more:hover,
    .txn-row-more[aria-expanded="true"] { background: var(--surface-sunken); color: var(--text); }
    .txn-row-more:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 2px; }

    .txn-row-tag {
      max-width: 100%;
      padding: 0 var(--space-2);
      border-radius: 999px;
      color: var(--tag-fg);
      background: var(--tag-bg);
      font-size: var(--text-xs);
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .txn-row-tag a { color: inherit; }
    .txn-row-tag.is-good { --tag-fg: var(--good); --tag-bg: var(--good-tint); }
    .txn-row-tag.is-info { --tag-fg: var(--info); --tag-bg: var(--info-tint); }
    .txn-row-tag.is-attention { --tag-fg: var(--attention); --tag-bg: var(--attention-tint); }
    .txn-row-tag.is-neutral { --tag-fg: var(--text-muted); --tag-bg: var(--surface-muted); }
  `;
}

/** One markup, three densities: one line from 1000 px, two from 768, three on phones (UX.md › Breakpoints) */
export function getTransactionsPageRowStyles(): string {
  return `
    ${ROW} {
      --txn-row-icon-size: 28px;
      display: grid;
      grid-template-columns: var(--txn-row-icon-size) minmax(0, 1fr) auto auto;
      grid-template-areas: "icon desc amount more" ". tag primary primary" ". facts facts facts";
      align-items: center;
      gap: var(--space-1) var(--space-2);
      padding: var(--space-1) var(--space-3);
    }
    ${ROW} .txn-row-icon { grid-area: icon; align-self: start; }
    ${ROW} .txn-row-icon .txn-row-svg { width: 16px; height: 16px; }
    ${ROW} .txn-row-body,
    ${ROW} .txn-row-primary,
    ${ROW} .txn-row-state,
    ${ROW} .txn-row-actions { display: contents; }
    ${ROW} .txn-row-desc { display: contents; line-height: 1.25; }
    ${ROW} .txn-row-desc-text { grid-area: desc; min-width: 0; overflow-wrap: anywhere; }
    ${ROW} .txn-row-tag { grid-area: tag; justify-self: start; }
    ${ROW} .txn-row-amount { grid-area: amount; align-self: start; }
    ${ROW} .txn-row-facts { grid-area: facts; }
    ${ROW} .txn-row-actions > .row-menu { grid-area: more; justify-self: end; }
    ${ROW} .txn-row-actions > .btn { grid-area: primary; justify-self: end; min-height: var(--target-min); }
    ${ROW} .txn-row-actions > :not(.row-menu):not(.btn),
    ${ROW} .txn-row-picker,
    ${ROW} .transaction-labels,
    ${ROW} .txn-row-body > .alert { grid-column: 2 / -1; }
    ${ROW} [data-fact="date"] { white-space: nowrap; }
    ${ROW} .transaction-labels:has(.labels-none):has(.transaction-labels-picker[hidden]) { display: none; }
    ${ROW}[data-highlighted="true"] { background: var(--accent-tint); box-shadow: inset 3px 0 0 var(--accent); }
    ${ROW}[data-highlighted="true"]:focus { outline: none; }

    ${ROW}.has-gutter {
      grid-template-columns: var(--target-min) var(--txn-row-icon-size) minmax(0, 1fr) auto auto;
      grid-template-areas: "gutter icon desc amount more" ". . tag primary primary" ". . facts facts facts";
    }
    ${ROW} .txn-row-gutter { grid-area: gutter; padding-top: 0; align-self: center; }
    ${ROW}.has-gutter .txn-row-actions > :not(.row-menu):not(.btn),
    ${ROW}.has-gutter .txn-row-picker,
    ${ROW}.has-gutter .transaction-labels,
    ${ROW}.has-gutter .txn-row-body > .alert { grid-column: 3 / -1; }

    ${getCompactRowStyles()}

    @media (max-width: 767.98px) {
      ${ROW} .txn-row-actions > .row-menu { display: inline-block; }
      ${ROW} .txn-row-actions .row-menu-list { position: absolute; }
      ${ROW} .txn-row-more { min-width: 44px; min-height: 44px; }
      ${ROW} .txn-row-actions > .btn { min-height: 44px; }
    }

    @media (min-width: 768px) {
      ${ROW} {
        grid-template-columns: var(--txn-row-icon-size) minmax(0, 1fr) auto 8rem var(--target-min);
        grid-template-areas: "icon desc amount primary more" ". facts facts facts facts";
      }
      ${ROW}.has-gutter {
        grid-template-columns: var(--target-min) var(--txn-row-icon-size) minmax(0, 1fr) auto 8rem var(--target-min);
        grid-template-areas: "gutter icon desc amount primary more" ". . facts facts facts facts";
      }
      ${ROW} .txn-row-desc { grid-area: desc; display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
      ${ROW} .txn-row-desc-text { max-width: 100%; }
      ${ROW} .txn-row-icon,
      ${ROW} .txn-row-amount { align-self: center; }
    }

    @media (min-width: 1000px) {
      ${ROW} {
        grid-template-columns:
          var(--txn-row-icon-size) minmax(0, 1fr) 3.75rem minmax(0, 7rem) minmax(0, 8rem) minmax(0, 6.5rem)
          6rem 8rem var(--target-min);
        grid-template-areas: "icon desc date account category bucket amount primary more";
        min-height: 42px;
        padding-block: 2px;
      }
      ${ROW}.has-gutter {
        grid-template-columns:
          var(--target-min) var(--txn-row-icon-size) minmax(0, 1fr) 3.75rem minmax(0, 7rem) minmax(0, 8rem) minmax(0, 6.5rem)
          6rem 8rem var(--target-min);
        grid-template-areas: "gutter icon desc date account category bucket amount primary more";
      }
      ${ROW} .txn-row-facts { display: contents; }
      ${ROW} .txn-row-desc-text,
      ${ROW} .txn-row-tag { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      ${ROW} .txn-row-chip { display: flex; align-items: center; min-width: 0; white-space: nowrap; }
      ${ROW} .txn-row-chip > .txn-row-value,
      ${ROW} .txn-row-chip > .txn-row-was { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      ${ROW} .txn-row-chip > :is(.txn-row-svg, .txn-row-pencil, .txn-row-bucket-dot, .badge) { flex: none; }
      ${ROW} .txn-row-amount { text-align: right; }
      ${ROW} [data-fact="date"] { grid-area: date; }
      ${ROW} [data-fact="account"] { grid-area: account; display: block; overflow: hidden; text-overflow: ellipsis; }
      ${ROW} [data-fact="account"] > .txn-row-svg { vertical-align: -2px; }
      ${ROW} [data-fact="category"] { grid-area: category; }
      ${ROW} [data-fact="bucket"] { grid-area: bucket; }
    }
  `;
}
