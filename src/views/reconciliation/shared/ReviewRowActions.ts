/** Needs Review row actions: one primary for the row's group, the rest under Other (#2338), or beside it when there is only one (#2626) */

import type { TransactionWithMatch, TransferSuggestion } from "../../../models/Reconciliation";
import type { OffAmountSurprise } from "../../../services/SurpriseService";
import { escapeHtml, formatMoney } from "../../BaseView";
import { renderRowIcon } from "../../components/RowIcons";
import { renderRowMenu, rowMenuItem } from "../../components/RowMenu";
import { createForecastAttributes, forecastMatchContainer, occurrenceAttribute } from "./ManualMatchControls";

const PRIMARY = "btn btn-primary btn-sm";

export interface ConfirmMatch {
  forecastId: number;
  delayedFrom?: string;
  transactionId: number;
  month: string;
  suggested: boolean;
}

/** Links a plan item to its top match; Accept all collects the ones marked data-suggested */
export function confirmMatchButton(c: ConfirmMatch, label: string): string {
  return `<button type="button" class="${PRIMARY} btn-confirm-inline" data-action="confirm-inline-match"
          data-forecast-id="${c.forecastId}" data-transaction-id="${c.transactionId}"
          data-month="${escapeHtml(c.month)}"${occurrenceAttribute(c.delayedFrom)}${c.suggested ? ' data-suggested="true"' : ""}
          title="Confirm this match">${label}</button>`;
}

function findMatchAttributes(t: TransactionWithMatch, month: string): string {
  return `data-action="open-match-modal" data-match-type="transaction" data-item-id="${t.transaction_id}" data-month="${escapeHtml(month)}"`;
}

export function findMatchPrimary(t: TransactionWithMatch, month: string): string {
  return `<button type="button" class="${PRIMARY} btn-find-match" ${findMatchAttributes(t, month)}>${renderRowIcon("link")} Find Match</button>`;
}

const menuItem = rowMenuItem;
const otherMenu = (items: string[]): string => renderRowMenu(items);

export function findMatchItem(t: TransactionWithMatch, month: string): string {
  return menuItem(findMatchAttributes(t, month), `${renderRowIcon("link")} Find Match`);
}

// The plan item folds into this row, so its own Find Match lives here (#2338).
function planMatchItem(c: ConfirmMatch): string {
  return menuItem(
    `data-action="open-match-modal" data-match-type="forecast" data-item-id="${c.forecastId}" data-month="${escapeHtml(c.month)}"${occurrenceAttribute(c.delayedFrom)}`,
    `${renderRowIcon("link")} Match plan to another charge`,
  );
}

export function createPlanItem(t: TransactionWithMatch): string {
  return menuItem(createForecastAttributes(t), `${renderRowIcon("plus")} Create plan item`);
}

export function markAsTransferItem(t: TransactionWithMatch): string {
  return menuItem(
    `data-action="mark-as-transfer" data-testid="mark-as-transfer" data-transaction-id="${t.transaction_id}" data-account="${escapeHtml(t.account)}"`,
    `${renderRowIcon("transfer")} Mark as transfer`,
  );
}

export function markReviewedItem(t: TransactionWithMatch, month: string): string {
  return menuItem(
    `data-action="mark-row-reviewed" data-testid="mark-row-reviewed" data-transaction-id="${t.transaction_id}" data-month="${escapeHtml(month)}"`,
    `${renderRowIcon("check")} Mark as reviewed`,
  );
}

// Opens its inline form in the row, which names the charge (public/ask-about-controller.js, #2689).
const ASK_ABOUT_ITEM = menuItem(`data-action="ask-about-open"`, `${renderRowIcon("mail")} Ask about it`);

export function noPlanActions(t: TransactionWithMatch, month: string): string {
  return findMatchPrimary(t, month) + otherMenu([createPlanItem(t), markAsTransferItem(t), ASK_ABOUT_ITEM, markReviewedItem(t, month)]);
}

/** The folded plan item's own fields, which its Delay and Cancel forms need */
export type FoldedPlan = Pick<PlanRowTarget, "amount" | "notes" | "frequency">;

// The plan item folds into this row, so its Delay and Cancel forms open from here (#2362).
export function suggestedActions(t: TransactionWithMatch, confirm: ConfirmMatch, plan: FoldedPlan): string {
  const target: PlanRowTarget = { ...plan, forecastId: confirm.forecastId, delayedFrom: confirm.delayedFrom, month: confirm.month };
  return forecastMatchContainer(
    target.forecastId,
    target.delayedFrom,
    target.amount,
    target.notes,
    confirmMatchButton(confirm, "Accept") +
      otherMenu([
        findMatchItem(t, confirm.month),
        planMatchItem(confirm),
        planDelayItem(target),
        planCancelItem(target),
        createPlanItem(t),
        markAsTransferItem(t),
        ASK_ABOUT_ITEM,
        markReviewedItem(t, confirm.month),
      ]),
  );
}

export interface TransferPairIds {
  firstId: number;
  secondId: number;
}

function pairIds({ firstId, secondId }: TransferPairIds): string {
  return `data-first-id="${firstId}" data-second-id="${secondId}"`;
}

export function pairTransferButton(ids: TransferPairIds): string {
  return `<button type="button" class="${PRIMARY}" data-action="pair-transfer" data-testid="transfer-pair" ${pairIds(ids)}>Mark as transfer</button>`;
}

export function dismissTransferItem(ids: TransferPairIds): string {
  return menuItem(`data-action="dismiss-transfer" data-testid="transfer-dismiss" ${pairIds(ids)}`, `${renderRowIcon("close")} Not a transfer`);
}

export function transferActions(t: TransactionWithMatch, pair: TransferSuggestion, month: string): string {
  const ids = { firstId: pair.out.transaction_id, secondId: pair.into.transaction_id };
  return (
    pairTransferButton(ids) +
    otherMenu([
      dismissTransferItem(ids),
      findMatchItem(t, month),
      createPlanItem(t),
      ASK_ABOUT_ITEM,
      markReviewedItem(t, month),
    ])
  );
}

/** Update plan opens the plan item's Update plan dialog with the charge's amount from its month (#2464); Accept beside it keeps the plan and reviews this month (#2626) */
export function offAmountActions(s: OffAmountSurprise, month: string): string {
  const forecast = `data-forecast-id="${s.forecastId}"`;
  return (
    `<button type="button" class="${PRIMARY}" data-action="update-plan" data-testid="off-amount-update" ${forecast} data-amount="${s.amount}" data-month="${escapeHtml(month)}" aria-haspopup="dialog">Update plan</button>` +
    `<button type="button" class="btn btn-secondary btn-sm" data-action="mark-row-reviewed" data-testid="off-amount-accept" ${forecast} data-month="${escapeHtml(month)}"${occurrenceAttribute(s.delayedFrom)}>Accept ${formatMoney(Math.abs(s.amount))}</button>`
  );
}

export interface PlanRowTarget {
  forecastId: number;
  delayedFrom?: string;
  amount: number;
  notes?: string;
  frequency?: string;
  month: string;
}

function planFindMatchAttributes(p: PlanRowTarget): string {
  return `data-action="open-match-modal" data-match-type="forecast" data-item-id="${p.forecastId}" data-month="${escapeHtml(p.month)}"${occurrenceAttribute(p.delayedFrom)}`;
}

// Delay and Cancel open their inline form in the row (public/reconciliation-controller.js) and hide this group until it closes.
function planDelayItem(p: PlanRowTarget): string {
  return menuItem(
    `data-action="show-delay-options" data-forecast-id="${p.forecastId}" data-month="${escapeHtml(p.month)}"${occurrenceAttribute(p.delayedFrom)}`,
    `${renderRowIcon("clock")} Delay`,
  );
}

function planCancelItem(p: PlanRowTarget): string {
  return menuItem(
    `data-action="show-cancel-options" data-forecast-id="${p.forecastId}"${occurrenceAttribute(p.delayedFrom)} data-frequency="${escapeHtml(p.frequency || "monthly")}"`,
    `${renderRowIcon("ban")} Cancel`,
  );
}

function planReviewedItem(p: PlanRowTarget): string {
  return menuItem(
    `data-action="mark-row-reviewed" data-testid="mark-row-reviewed" data-forecast-id="${p.forecastId}"${occurrenceAttribute(p.delayedFrom)} data-month="${escapeHtml(p.month)}"`,
    `${renderRowIcon("check")} Mark as reviewed`,
  );
}

/** Confirm is the primary when the plan item has a top match, else Find Match; the rest sits under Other */
export function planActions(p: PlanRowTarget, confirm?: ConfirmMatch): string {
  const findMatch = menuItem(planFindMatchAttributes(p), `${renderRowIcon("link")} Find Match`);
  const primary = confirm
    ? confirmMatchButton(confirm, "Confirm")
    : `<button type="button" class="${PRIMARY} btn-find-match" ${planFindMatchAttributes(p)}>${renderRowIcon("link")} Find Match</button>`;
  const items = [planDelayItem(p), planCancelItem(p), planReviewedItem(p)];
  return forecastMatchContainer(
    p.forecastId,
    p.delayedFrom,
    p.amount,
    p.notes,
    primary + otherMenu(confirm ? [findMatch, ...items] : items),
  );
}
