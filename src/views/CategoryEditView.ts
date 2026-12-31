/** Categories (#2477): which categories are in use, on compact rows, and the one place a category's bucket is set */

import {
  CATEGORIES_PATH,
  CATEGORY_SHOWS,
  CATEGORY_SHOW_LABELS,
  CategoriesAnswer,
  CategoriesPageData,
  CategoryShow,
  categoriesPageUrl,
} from "../models/CategoriesPage";
import type { CategoryWithPath } from "../models/Category";
import { escapeHtml, jsonAttr, wrapWithNavigation } from "./BaseView";
import { generateCategoryOptions } from "./components/CategoryDropdown";
import { getCategoryRowStyles, renderCategoryGroup } from "./components/CategoryRow";
import { getRowMenuStyles, renderRowMenu, rowMenuItem } from "./components/RowMenu";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { generateStarterOffer, getStarterOfferStyles } from "./StarterOfferView";
import { getToSortStyles, renderToSort, renderToSortPicker } from "./components/ToSortList";

export const CATEGORY_RESULTS_ID = "category-results";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function answerHead(answer: CategoriesAnswer): string {
  const inUse = `${plural(answer.inUse, "category", "categories")} in use.`;
  return answer.ruleCharges > 0 ? `${inUse} Rules file ${plural(answer.ruleCharges, "charge", "charges")} for you.` : inUse;
}

function renderAnswer(answer: CategoriesAnswer): string {
  const facts = [
    `<li data-testid="categories-fact-rules">${plural(answer.rules, "rule", "rules")}</li>`,
    `<li data-testid="categories-fact-merchants">${plural(answer.merchants, "merchant still needs", "merchants still need")} a category</li>`,
    `<li data-testid="categories-fact-unused">${plural(answer.unused, "category", "categories")} never used</li>`,
  ];
  return `<section class="card categories-answer" data-testid="categories-answer" aria-label="Categories at a glance">
      <h2 class="categories-answer-head" data-testid="categories-answer-head">${escapeHtml(answerHead(answer))}</h2>
      <ul class="categories-answer-facts">${facts.join("")}</ul>
    </section>`;
}

function menuLink(url: string, label: string, testId: string): string {
  return `<a class="row-menu-item" role="menuitem" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="${testId}">${label}</a>`;
}

function starterItem(data: CategoriesPageData): string {
  if (data.starterOffer) return rowMenuItem(`data-action="starter-offer-review" data-testid="categories-starter"`, "Starter categories");
  return rowMenuItem(
    `data-action="starter-offer-review" data-testid="categories-starter" aria-disabled="true"`,
    `Starter categories <span class="row-menu-reason" data-testid="categories-starter-disabled-reason">Nothing new to offer</span>`,
  );
}

function renderMore(data: CategoriesPageData): string {
  const items = [
    rowMenuItem(`data-action="sync-categories" data-testid="categories-sync"`, "Sync from transactions"),
    starterItem(data),
    menuLink("/budget-rules/config", "Bucket targets", "categories-bucket-targets"),
  ];
  return renderRowMenu(items, { html: "⋯", label: "More for Categories", className: "btn btn-secondary categories-more" });
}

function renderBar(data: CategoriesPageData): string {
  return `<form id="category-search-form" class="categories-bar" role="search" aria-label="Categories"
      hx-get="${CATEGORIES_PATH}" hx-target="#${CATEGORY_RESULTS_ID}" hx-select="#${CATEGORY_RESULTS_ID}" hx-swap="outerHTML" hx-push-url="true"
      hx-trigger="submit, categories-apply" hx-sync="this:replace">
      <input type="hidden" name="show" value="${data.show}">
      <input type="search" name="q" class="form-input categories-search" value="${escapeHtml(data.q)}" placeholder="Find a category or rule" aria-label="Find a category or rule" autocomplete="off" data-action="categories-search" data-testid="categories-search">
      <button type="button" class="btn btn-primary" data-action="category-new" data-testid="category-new" aria-expanded="false" aria-controls="category-new-form">+ New category</button>
      ${renderMore(data)}
    </form>`;
}

function parentBuckets(categories: CategoryWithPath[]): Record<number, string | null> {
  return Object.fromEntries(categories.map((c) => [c.id, c.effectiveBucket?.kind === "bucket" ? c.effectiveBucket.name : null]));
}

function renderNewForm(data: CategoriesPageData, categories: CategoryWithPath[], tree: CategoryWithPath[]): string {
  const buckets = data.buckets.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("");
  return `<form id="category-new-form" class="card categories-new-form" data-testid="category-new-form" data-parent-buckets="${jsonAttr(parentBuckets(categories))}" hidden>
      <div class="categories-new-field"><label for="category-new-name">Name</label>
        <input type="text" id="category-new-name" class="form-input" data-testid="category-new-name" autocomplete="off"></div>
      <div class="categories-new-field"><label for="category-new-parent">Under</label>
        <div class="txn-row-picker-list"><select id="category-new-parent" data-testid="category-new-parent" data-searchable="list"><option value="">(Top level)</option>${generateCategoryOptions({ categories: tree, valueBy: "id" })}</select></div></div>
      <div class="categories-new-field"><label for="category-new-bucket">Bucket</label>
        <select id="category-new-bucket" data-testid="category-new-bucket"><option value="default">Let fi-fore pick (assumed)</option>${buckets}</select></div>
      <div class="categories-new-actions">
        <button type="submit" class="btn btn-primary" data-testid="category-new-add">Add</button>
        <button type="button" class="btn btn-secondary" data-action="category-new-cancel" data-testid="category-new-cancel">Cancel</button>
      </div>
      <p class="categories-new-error" data-testid="category-new-error" role="alert" hidden></p>
    </form>`;
}

function showChip(show: CategoryShow, data: CategoriesPageData): string {
  return `<button type="button" class="btn btn-secondary btn-sm segment" data-action="categories-show" data-show="${show}" aria-pressed="${show === data.show}">${CATEGORY_SHOW_LABELS[show]} <span class="segment-count">${data.counts[show]}</span></button>`;
}

function renderShowChips(data: CategoriesPageData): string {
  return `<div class="segmented categories-show" role="group" aria-label="Show" data-testid="categories-show">${CATEGORY_SHOWS.map((show) => showChip(show, data)).join("")}</div>`;
}

function emptyWords(data: CategoriesPageData): string {
  if (data.q) return `No category matches “${escapeHtml(data.q)}”.`;
  if (data.show === "with-rules") return "No rules yet. Add one from a category's ⋯, or choose Always do this when you change a charge's category.";
  if (data.show === "assumed") return "No category has an assumed bucket. Every bucket is your choice.";
  if (data.show === "unused") return "Every category has charges.";
  if (data.show === "to-sort") return "Nothing to sort. Every charge has a category.";
  return "No charges have a category yet.";
}

function renderFooter(data: CategoriesPageData): string {
  if (data.show !== "in-use" || data.counts.unused === 0) return "";
  const href = categoriesPageUrl({ show: "unused", q: data.q });
  return `<p class="categories-footer" data-testid="categories-unused-footer">${plural(data.counts.unused, "category", "categories")} never used. <a href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true">Show unused</a></p>`;
}

function renderList(data: CategoriesPageData): string {
  const groups = data.groups.map(renderCategoryGroup).join("");
  if (groups) return `<div class="category-section category-groups" data-testid="category-groups">${groups}</div>`;
  if (data.toSort.groups.length > 0) return "";
  return `<p class="category-section categories-empty" data-testid="categories-empty">${emptyWords(data)}</p>`;
}

function renderResults(data: CategoriesPageData): string {
  const reloadUrl = categoriesPageUrl({ show: data.show, q: data.q, scope: data.toSort.scope });
  return `<div id="${CATEGORY_RESULTS_ID}" class="categories-results" data-reload-url="${escapeHtml(reloadUrl)}">
      ${renderShowChips(data)}
      ${renderToSort(data.toSort)}
      ${renderList(data)}
      ${renderFooter(data)}
    </div>`;
}

function getCategoriesStyles(): string {
  return `
    .categories-page { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) 0; min-width: 0; }
    .categories-answer { display: grid; gap: var(--space-1); padding: var(--space-3) var(--space-4); }
    .categories-answer-head { margin: 0; font-size: var(--text-lg); font-weight: 700; }
    .categories-answer-facts { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); margin: 0; padding: 0; list-style: none; color: var(--text-muted); font-size: var(--text-sm); }
    .categories-answer-facts li + li::before { content: "· "; }
    .categories-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .categories-bar .form-input, .categories-bar > .btn { box-sizing: border-box; min-height: var(--target-min); margin: 0; }
    .categories-search { flex: 1 1 14rem; min-width: 0; width: auto; }
    .categories-more { min-width: var(--target-min); min-height: var(--target-min); }
    .categories-new-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); padding: var(--space-3); }
    .categories-new-form[hidden] { display: none; }
    .categories-new-field { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; flex: 1 1 12rem; }
    .categories-new-field label { font-size: var(--text-xs); color: var(--text-muted); }
    .categories-new-actions { display: flex; gap: var(--space-2); }
    .categories-new-error { flex-basis: 100%; margin: 0; }
    .categories-new-error[hidden] { display: none; }
    .categories-results { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .segmented.categories-show { flex-wrap: wrap; gap: var(--space-1); }
    .segmented.categories-show .segment { border-radius: 999px; }
    .categories-show .segment-count { font-weight: 400; color: inherit; }
    .category-section {
      background: var(--surface);
      border: 1px solid transparent;
      border-radius: var(--card-radius);
      box-shadow: var(--card-shadow);
      min-width: 0;
    }
    .categories-empty { margin: 0; padding: var(--space-3) var(--space-4); color: var(--text-muted); }
    .categories-footer { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
  `;
}

/** The whole page; htmx swaps #category-results for Show and search */
export function generateCategoryEditView(data: CategoriesPageData): string {
  const openBucket = data.openBucket === undefined ? "" : ` data-open-bucket="${data.openBucket}"`;
  const content = `
    <style>
      ${getTransactionRowStyles()}
      ${getRowMenuStyles()}
      ${getCategoryRowStyles()}
      ${getCategoriesStyles()}
      ${getStarterOfferStyles()}
      ${getToSortStyles()}
    </style>
    <div class="categories-page" data-controller="category-edit" data-testid="categories-page"${openBucket}>
      <div id="category-content">${generateStarterOffer(data.starterOffer)}</div>
      ${renderAnswer(data.answer)}
      ${renderBar(data)}
      ${renderNewForm(data, data.categories, data.tree)}
      ${renderResults(data)}
      ${renderToSortPicker(data)}
    </div>
    <script src="/category-view-controller.js"></script>
    <script src="/category-edit-controller.js"></script>`;
  return wrapWithNavigation("Categories", content, "categories");
}
