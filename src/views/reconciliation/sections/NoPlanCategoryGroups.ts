/** No plan item yet, split by category with a budget for the group (#2557); public/needs-review-category-controller.js opens, closes and widens each */

import type { NoPlanCategoryGroup } from "../../../services/needsReviewGroups";
import { escapeHtml, formatMoney } from "../../BaseView";
import { renderBankRow } from "../../components/TransactionRow";
import { categoryIconFor, renderRowIcon, rowIconMask } from "../../components/RowIcons";
import { renderRowMenu, rowMenuItem } from "../../components/RowMenu";

// A category longer than this shows its first rows and a Show N more link, so one busy store can't bury the rest.
export const CATEGORY_ROWS_SHOWN = 5;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

function merchantsLine(group: NoPlanCategoryGroup): string {
  const words = group.merchants.map((m) => `${m.name} ${m.count}`).join(" · ");
  return `<span class="review-category-merchants">${escapeHtml(words)}</span>`;
}

function toggleButton(group: NoPlanCategoryGroup, listId: string): string {
  const summary = `${plural(group.transactions.length, "charge", "charges")} · ${formatMoney(group.total)}`;
  return `<button type="button" class="review-category-toggle" data-action="toggle-review-category" data-testid="review-category-toggle" aria-expanded="true" aria-controls="${listId}">`
    + `<span class="review-category-icon">${renderRowIcon(categoryIconFor(group.category))}</span>`
    + `<span class="review-category-text"><span class="review-category-title"><span class="review-category-name">${escapeHtml(group.category)}</span> · ${summary}</span>${merchantsLine(group)}</span>`
    + `</button>`;
}

function budgetAttributes(category: string, month: string): string {
  return `data-action="review-set-budget" data-category="${escapeHtml(category)}" data-month="${escapeHtml(month)}" aria-haspopup="dialog"`;
}

function parentBudgetMenu(group: NoPlanCategoryGroup, month: string): string {
  const parent = group.parentBudget;
  if (!parent) return "";
  const covers = `<span class="review-category-covers">Covers ${escapeHtml(parent.subcategories.join(", "))}</span>`;
  return renderRowMenu([
    rowMenuItem(
      `${budgetAttributes(parent.category, month)} data-testid="review-category-set-parent-budget"`,
      `<span class="review-category-menu-words">Set a budget for ${escapeHtml(parent.category)}${covers}</span>`,
    ),
  ]);
}

function budgetActions(group: NoPlanCategoryGroup, month: string): string {
  if (!group.budget) return "";
  const set = `<button type="button" class="btn btn-secondary btn-sm" ${budgetAttributes(group.budget.category, month)} data-testid="review-category-set-budget">Set a budget for ${escapeHtml(group.budget.category)}</button>`;
  const note = `<span class="review-category-note">One budget covers all ${group.transactions.length}</span>`;
  return `<div class="review-category-actions"><span class="review-category-buttons">${set}${parentBudgetMenu(group, month)}</span>${note}</div>`;
}

function rows(group: NoPlanCategoryGroup, month: string): string {
  return group.transactions
    .map((t, i) => renderBankRow(t, { surface: "needs-review", month, hidden: i >= CATEGORY_ROWS_SHOWN }))
    .join("");
}

function showMoreLink(group: NoPlanCategoryGroup, listId: string): string {
  const more = group.transactions.length - CATEGORY_ROWS_SHOWN;
  if (more <= 0) return "";
  return `<button type="button" class="review-category-more" data-action="show-more-review-category" data-testid="review-category-more" aria-controls="${listId}">Show ${more} more</button>`;
}

function renderCategory(group: NoPlanCategoryGroup, index: number, month: string): string {
  const listId = `review-category-${index}-rows`;
  return `<div class="review-category" data-testid="review-category" data-category="${escapeHtml(group.category)}">`
    + `<div class="review-category-header">${toggleButton(group, listId)}${budgetActions(group, month)}</div>`
    + `<div class="review-category-body">`
    + `<ul class="txn-row-list" id="${listId}" data-controller="transaction-row" aria-label="${escapeHtml(group.category)}">${rows(group, month)}</ul>`
    + showMoreLink(group, listId)
    + `</div></div>`;
}

export function renderNoPlanCategories(groups: NoPlanCategoryGroup[], month: string): string {
  return groups.map((group, i) => renderCategory(group, i, month)).join("");
}

export function getNoPlanCategoryStyles(): string {
  return `
    .review-category + .review-category { border-top: 1px solid var(--border); }
    .review-category-header {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: var(--space-2) var(--space-3);
      padding: var(--space-2) var(--space-3);
      background: var(--page-bg);
    }
    .review-category-toggle {
      display: flex;
      flex: 1 1 280px;
      align-items: flex-start;
      gap: var(--space-2);
      min-height: var(--target-min);
      padding: var(--space-1) 0;
      border: none;
      background: none;
      color: var(--text);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .review-category-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
    .review-category-toggle::before {
      content: "";
      flex: none;
      width: 16px;
      height: 16px;
      margin-top: 3px;
      background: currentColor;
      mask: ${rowIconMask("chevron")} center / contain no-repeat;
      transition: transform 0.15s ease;
    }
    .review-category-toggle[aria-expanded="false"]::before { transform: rotate(-90deg); }
    .review-category-icon { display: inline-flex; flex: none; padding-top: 2px; }
    .review-category-icon .txn-row-svg { width: 18px; height: 18px; color: var(--text-muted); }
    .review-category-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .review-category-title { font-size: var(--text-sm); }
    .review-category-name { font-weight: 700; }
    .review-category-merchants { color: var(--text-muted); font-size: var(--text-sm); overflow-wrap: anywhere; }
    .review-category-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; margin-left: auto; max-width: 100%; }
    .review-category-buttons { display: flex; gap: var(--space-2); max-width: 100%; }
    .review-category-buttons > .btn { min-width: 0; white-space: normal; text-align: left; overflow-wrap: anywhere; }
    .review-category-note { color: var(--text-muted); font-size: var(--text-sm); }
    .review-category-menu-words { display: flex; flex-direction: column; align-items: flex-start; }
    .review-category-covers { color: var(--text-muted); font-size: var(--text-xs); white-space: normal; }
    .review-category-body[hidden] { display: none; }
    .review-category .txn-row[hidden] { display: none; }
    .review-category-more {
      display: block;
      min-height: var(--target-min);
      margin: 0 var(--space-3) var(--space-1);
      padding: 0 var(--space-1);
      border: none;
      background: none;
      color: var(--accent);
      font: inherit;
      font-size: var(--text-sm);
      text-decoration: underline;
      cursor: pointer;
    }
    .review-category-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }

    @media (max-width: 767.98px) {
      .review-category-actions { align-items: flex-start; margin-left: 0; }
      .review-category-buttons .btn { min-height: 44px; }
    }
  `;
}
