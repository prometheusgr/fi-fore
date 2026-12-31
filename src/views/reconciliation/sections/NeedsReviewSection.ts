/** Needs Review: unmatched forecasts and transactions waiting for a match, a delay or a review */

import {
  ForecastItemWithMatch,
  MonthlyReconciliation,
  TransactionWithMatch,
  TransferLegSummary,
  TransferSuggestion,
  MatchSuggestion,
  PastCharge,
  rowOccurrenceKey,
} from "../../../models/Reconciliation";
import { generateTransferItems } from "../shared/TransferControls";
import { escapeHtml, generateLoadingPlaceholder } from "../../BaseView";
import { renderEmptyState } from "../../components/EmptyState";
import { MONTH_URL, monthPlanUrl } from "../../components/MonthLensBar";
import { buildTopSuggestionMap } from "../../../services/suggestedMatches";
import {
  countNeedsReviewGroups,
  groupNeedsReview,
  type NeedsReviewGroups,
  type NoPlanCategoryContext,
} from "../../../services/needsReviewGroups";
import { renderNoPlanCategories } from "./NoPlanCategoryGroups";
import type { OffAmountSurprise } from "../../../services/SurpriseService";
import { renderOffAmountGroupRows } from "./OffAmountGroup";
import { renderBankRow, renderPlanRow, rowWhy } from "../../components/TransactionRow";
import { renderRowIcon, type RowIconName } from "../../components/RowIcons";
import { getSuggestedBadge } from "../../components/Badges";
import { renderMatchCompare } from "../../components/MatchCompare";
import { suggestedActions, transferActions } from "../shared/ReviewRowActions";

export interface NeedsReviewExtras extends NoPlanCategoryContext {
  offAmount?: OffAmountSurprise[];
  pastCharges?: Map<number, PastCharge[]>;
  /** The page's account filter, so the deferred Reviewed rows match it (#1715). */
  accountTypes?: string[];
  /** The household's month: its unseen plan items are still coming, not missed (#2630). */
  monthRunning?: boolean;
  /** An earlier month: its unseen plan items are missed, listed but not counted (#2677). */
  monthEnded?: boolean;
}

interface PlanRowContext {
  topSuggestionMap: Map<string, MatchSuggestion>;
  suggestedKeys: Set<string>;
  pastCharges: Map<number, PastCharge[]>;
}

function planItemRow(f: ForecastItemWithMatch, month: string, context: PlanRowContext): string {
  const key = rowOccurrenceKey(f);
  return renderPlanRow(f, { surface: "needs-review", month }, {
    suggestion: context.topSuggestionMap.get(key),
    suggested: context.suggestedKeys.has(key),
    pastCharges: context.pastCharges.get(f.forecast_id),
  });
}

function groupsFor(
  unmatchedForecasts: ForecastItemWithMatch[],
  unmatchedTransactions: TransactionWithMatch[],
  matchSuggestions: MatchSuggestion[] = [],
  offAmount: OffAmountSurprise[] = [],
  transferSuggestions: TransferSuggestion[] = [],
  noPlan: NoPlanCategoryContext = {},
): NeedsReviewGroups {
  return groupNeedsReview({
    forecasts: unmatchedForecasts,
    transactions: unmatchedTransactions,
    suggestions: matchSuggestions,
    transferSuggestions,
    offAmount,
    ...noPlan,
  });
}

/** The decisions Needs Review asks for, one per row; its heading and the Days tab pill show it */
export function countNeedsReview(
  unmatchedForecasts: ForecastItemWithMatch[],
  unmatchedTransactions: TransactionWithMatch[],
  matchSuggestions: MatchSuggestion[] = [],
  offAmount: OffAmountSurprise[] = [],
  transferSuggestions: TransferSuggestion[] = [],
  monthEnded = false,
): number {
  return countNeedsReviewGroups(
    groupsFor(unmatchedForecasts, unmatchedTransactions, matchSuggestions, offAmount, transferSuggestions),
    monthEnded,
  );
}

interface ReviewGroup {
  key: string;
  tone: "good" | "info" | "danger" | "attention" | "neutral";
  icon: RowIconName;
  title: string;
  noun: [string, string];
}

// Fixed order, quickest wins first (#2338); plan items not seen yet keep their place after the four.
const REVIEW_GROUPS = {
  suggested: { key: "suggested", tone: "good", icon: "link", title: "Match suggested", noun: ["transaction", "transactions"] },
  transfer: { key: "transfer", tone: "info", icon: "transfer", title: "Looks like a transfer", noun: ["transaction", "transactions"] },
  offAmount: { key: "off-amount", tone: "danger", icon: "offPlan", title: "Off its plan amount", noun: ["charge", "charges"] },
  noPlan: { key: "no-plan", tone: "attention", icon: "noPlan", title: "No plan item yet", noun: ["transaction", "transactions"] },
  planItems: { key: "plan-items", tone: "neutral", icon: "calendar", title: "Plan items not seen yet", noun: ["plan item", "plan items"] },
  missed: { key: "plan-items", tone: "neutral", icon: "calendar", title: "Missed", noun: ["plan item", "plan items"] },
  stillComing: { key: "plan-items", tone: "neutral", icon: "calendar", title: "Still coming", noun: ["plan item", "plan items"] },
} satisfies Record<string, ReviewGroup>;

/** A bordered block under a tinted header: icon, words and count, so the tone never speaks alone; the header slot takes a group action */
function renderGroupBlock(group: ReviewGroup, count: number, body: string, slot = ""): string {
  if (count === 0) return "";
  const titleId = `review-group-${group.key}-title`;
  const counted = `${count} ${group.noun[count === 1 ? 0 : 1]}`;
  return `
    <section class="review-group is-${group.tone}" data-testid="review-group-${group.key}" aria-labelledby="${titleId}">
      <div class="review-group-header">${renderRowIcon(group.icon)}<h3 id="${titleId}" class="review-group-title">${group.title}</h3><span class="review-group-count">${counted}</span><span class="review-group-actions" data-testid="review-group-actions">${slot}</span></div>
      ${body}
    </section>`;
}

function renderReviewGroup(group: ReviewGroup, rows: string[], options: { slot?: string; listTestId?: string } = {}): string {
  const listTestId = options.listTestId ? ` data-testid="${options.listTestId}"` : "";
  const list = `<ul class="txn-row-list" data-controller="transaction-row"${listTestId} aria-label="${group.title}">${rows.join("")}</ul>`;
  return renderGroupBlock(group, rows.length, list, options.slot);
}

function suggestedRows(groups: NeedsReviewGroups, month: string): string[] {
  const options = { surface: "needs-review" as const, month };
  return groups.suggested.map(({ transaction, forecast, suggestion }) => {
    const bulk = Boolean(suggestion.bulk_acceptable);
    return renderBankRow(transaction, options, {
      compare: renderMatchCompare(transaction, forecast, suggestion.evidence, bulk ? getSuggestedBadge() : ""),
      actions: suggestedActions(transaction, {
        forecastId: forecast.forecast_id,
        delayedFrom: forecast.delayed_from,
        transactionId: transaction.transaction_id,
        month,
        suggested: bulk,
      }, { amount: forecast.forecasted_amount, notes: forecast.notes, frequency: forecast.frequency }),
    });
  });
}

function transferRows(groups: NeedsReviewGroups, month: string): string[] {
  const options = { surface: "needs-review" as const, month };
  return groups.transfers.map(({ transaction, pair, direction }) => {
    const out = direction === "out";
    const other = out ? pair.into.account : pair.out.account;
    return renderBankRow(transaction, options, {
      why: rowWhy(other, out ? { glyph: "→", words: "to" } : { glyph: "←", words: "from" }),
      actions: transferActions(transaction, pair, month),
    });
  });
}

/** Like Accept all: only worth a header button when it saves more than one row's click */
function generatePairAllButton(groups: NeedsReviewGroups): string {
  const unambiguous = groups.transfers.filter((r) => r.pair.unambiguous).length;
  return unambiguous > 1
    ? `<button type="button" class="btn btn-secondary btn-sm" data-action="pair-all-transfers" data-testid="transfer-pair-all">Pair all ${unambiguous}</button>`
    : "";
}

/** Links the group's Suggested rows by id (#2339); like Pair all, only worth a button when it saves more than one Accept */
function generateAcceptAllButton(groups: NeedsReviewGroups, month: string): string {
  const count = groups.suggested.filter((r) => r.suggestion.bulk_acceptable).length;
  if (count < 2) return "";
  return `<button type="button" class="btn btn-secondary btn-sm" data-action="accept-suggested-matches"
                  data-testid="accept-suggested-matches" data-month="${escapeHtml(month)}"
                  title="Link every row marked Suggested to its match">Accept all (${count})</button>`;
}

// Its charges sit under category headers (#2557); the group's count still reads one per charge.
function noPlanGroup(groups: NeedsReviewGroups, month: string): string {
  return renderGroupBlock(REVIEW_GROUPS.noPlan, groups.noPlan.length, renderNoPlanCategories(groups.noPlanByCategory, month));
}

function planItemsGroup(monthRunning: boolean, monthEnded: boolean): ReviewGroup {
  if (monthEnded) return REVIEW_GROUPS.missed;
  return monthRunning ? REVIEW_GROUPS.stillComing : REVIEW_GROUPS.planItems;
}

function generateReviewGroups(groups: NeedsReviewGroups, month: string, plans: PlanRowContext, monthRunning = false, monthEnded = false): string {
  return [
    renderReviewGroup(REVIEW_GROUPS.suggested, suggestedRows(groups, month), { slot: generateAcceptAllButton(groups, month) }),
    renderReviewGroup(REVIEW_GROUPS.transfer, transferRows(groups, month), { slot: generatePairAllButton(groups) }),
    renderReviewGroup(REVIEW_GROUPS.offAmount, renderOffAmountGroupRows(groups.offAmount, month)),
    noPlanGroup(groups, month),
    renderReviewGroup(
      planItemsGroup(monthRunning, monthEnded),
      groups.planItems.map((f) => planItemRow(f, month, plans)),
      { listTestId: "unmatched-forecast-rows" },
    ),
  ].join("");
}

export interface ReviewedItems {
  forecasts: ForecastItemWithMatch[];
  transactions: TransactionWithMatch[];
  transfers?: TransferLegSummary[];
  transferSuggestions?: TransferSuggestion[];
}

/** The Reviewed list on the shared row (#1481); served on expand by GET /api/needs-review/:month/reviewed (#1715) */
export function generateReviewedList(
  reviewed: Pick<ReviewedItems, "forecasts" | "transactions">,
  month: string,
): string {
  const options = { surface: "reviewed" as const, month };
  const rows = [
    ...reviewed.forecasts.map((f) => renderPlanRow(f, options)),
    ...reviewed.transactions.map((t) => renderBankRow(t, options)),
  ];
  return `<ul class="txn-row-list" data-controller="transaction-row" data-testid="reviewed-rows"
              aria-label="Reviewed items">${rows.join("")}</ul>`;
}

function reviewedRowsUrl(month: string, accountTypes: string[] = []): string {
  const query = accountTypes.map((t) => `accountTypes=${encodeURIComponent(t)}`).join("&");
  return `/api/needs-review/${encodeURIComponent(month)}/reviewed${query ? `?${query}` : ""}`;
}

/** Reviewed items, collapsed, so a mistaken review can be undone; rows load on first open */
function generateReviewedItems(reviewed: ReviewedItems, month: string, accountTypes?: string[]): string {
  const transfers = generateTransferItems(reviewed.transfers ?? []);
  const count = reviewed.forecasts.length + reviewed.transactions.length;
  if (count === 0) return transfers;

  return `
    <details class="needs-review-subsection" data-testid="reviewed-items"
             hx-get="${escapeHtml(reviewedRowsUrl(month, accountTypes))}" hx-trigger="toggle once"
             hx-target="find .reviewed-items-body" hx-swap="innerHTML">
      <summary class="needs-review-subtitle">Show reviewed (${count})</summary>
      <div class="reviewed-items-body" data-error-slot>${generateLoadingPlaceholder()}</div>
    </details>
    ${transfers}
  `;
}

/** A month with no plan items, transactions or transfers has nothing to congratulate */
export function isEmptyMonth(
  reconciliation: Pick<
    MonthlyReconciliation,
    "forecast_items" | "transactions" | "transfer_transactions"
  >,
): boolean {
  return (
    reconciliation.forecast_items.length === 0 &&
    reconciliation.transactions.length === 0 &&
    reconciliation.transfer_transactions.length === 0
  );
}

function generateEmptyMonthSection(month: string, oob: string): string {
  return `
      <div id="needs-review-section" class="section needs-review-section"${oob}>
        ${renderEmptyState({
          message: "Nothing to reconcile yet. Import transactions or add plan items for this month.",
          actionLabel: "Add plan items",
          actionUrl: monthPlanUrl(month),
        })}
      </div>
    `;
}

/** Template indentation is ~half the markup on a big month; a newline run renders as one space either way */
function collapseIndentation(html: string): string {
  return html.replace(/\s*\n\s*/g, " ");
}

/** Generates the Needs Review section */
export function generateNeedsReviewSection(
  unmatchedForecasts: ForecastItemWithMatch[],
  unmatchedTransactions: TransactionWithMatch[],
  month: string,
  matchSuggestions?: MatchSuggestion[],
  reviewed: ReviewedItems = { forecasts: [], transactions: [] },
  options: { outOfBand?: boolean; monthIsEmpty?: boolean } & NeedsReviewExtras = {},
): string {
  const oob = options.outOfBand ? ' hx-swap-oob="true"' : "";
  const topSuggestionMap = buildTopSuggestionMap(matchSuggestions || []);
  const suggestedKeys = new Set(
    [...topSuggestionMap.entries()].filter(([, s]) => s.bulk_acceptable).map(([key]) => key),
  );
  const groups = groupsFor(
    unmatchedForecasts,
    unmatchedTransactions,
    matchSuggestions,
    options.offAmount,
    reviewed.transferSuggestions,
    { categories: options.categories, budgetedCategories: options.budgetedCategories },
  );
  const monthEnded = options.monthEnded === true;
  const totalNeedsReview = countNeedsReviewGroups(groups, monthEnded);
  const missedOnly = monthEnded && totalNeedsReview === 0 && groups.planItems.length > 0;

  if (totalNeedsReview === 0 && options.monthIsEmpty) {
    return generateEmptyMonthSection(month, oob);
  }

  if (totalNeedsReview === 0 && !missedOnly) {
    const anyReviewed =
      reviewed.forecasts.length +
        reviewed.transactions.length +
        (reviewed.transfers?.length ?? 0) >
      0;
    return `
      <div id="needs-review-section" class="section needs-review-section is-done"${oob}>
        <div class="section-header">
          <h2 class="section-title">✅ All plan items reconciled</h2>
        </div>
        <div class="alert alert-success all-reconciled-message">
          ${renderEmptyState({
            message: anyReviewed
              ? "Nothing left to review: every item is matched or reviewed."
              : "Every plan item is matched to a transaction.",
            actionLabel: "See month over month",
            actionUrl: MONTH_URL,
          })}
        </div>
        ${generateReviewedItems(reviewed, month, options.accountTypes)}
      </div>
    `;
  }

  return collapseIndentation(`
    <div id="needs-review-section" class="section needs-review-section"${oob}>
      <div class="section-header">
        <div>
          <h2 class="section-title">${missedOnly ? "✅ Nothing to review" : `<span class="needs-review-flag" aria-hidden="true">⚠</span> Needs Review (${totalNeedsReview} items)`}</h2>
          <p class="section-subtitle">${missedOnly ? "These plan items never showed up this month" : "Plan items and transactions that need your attention"}</p>
        </div>
        <div class="needs-review-actions-bar">
          <button type="button" class="btn btn-secondary" data-action="select-all-forecasts" title="Select all unmatched plan items">
            Select plan items
          </button>
          <button type="button" class="btn btn-secondary" data-action="select-all-transactions" title="Select the unmatched transactions on screen">
            Select transactions
          </button>
        </div>
      </div>

      <!-- Sticky under the jump-to bar; the controller shows it while something is selected. -->
      <div class="needs-review-bulk-bar" data-testid="bulk-actions-bar" hidden>
        <span id="bulk-selection-count-inline" class="bulk-selection-count-inline">0 selected</span>
        <div class="needs-review-bulk-bar-actions">
          <button type="button" class="btn btn-secondary" data-action="clear-review-selection"
                  data-testid="clear-selection" title="Clear all selections">
            Clear
          </button>
          <button type="button" class="btn btn-success" data-action="mark-reviewed" data-month="${escapeHtml(month)}"
                  data-testid="mark-selected-reviewed"
                  title="Mark selected items as reviewed: they leave this queue and match suggestions">
            ✓ Mark as Reviewed
          </button>
        </div>
      </div>

      ${generateReviewGroups(groups, month, {
        topSuggestionMap,
        suggestedKeys,
        pastCharges: options.pastCharges ?? new Map(),
      }, options.monthRunning, monthEnded)}
      ${generateReviewedItems(reviewed, month, options.accountTypes)}
    </div>
  `);
}
