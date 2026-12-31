/** To sort (#2480): one row per merchant with no category, its Choose category, and Always file it there */

import type { CategoriesPageData, ToSortData, ToSortScope } from "../../models/CategoriesPage";
import { categoriesPageUrl } from "../../models/CategoriesPage";
import type { CategoryWithPath } from "../../models/Category";
import type { MerchantGroup } from "../../utils/rulePattern";
import { formatShortDate } from "../../utils/dateUtils";
import { formatMoney } from "../../utils/formatMoney";
import { escapeHtml, jsonAttr, plural } from "../BaseView";
import { generateCategoryOptions } from "./CategoryDropdown";
import { renderRowIcon } from "./RowIcons";
import { quoteExamples } from "./RuleOffer";

// Merchants named in Review first before "and N more" (#904).
const OVERLAP_NAMES_SHOWN = 3;

export const TO_SORT_PICKER_ID = "to-sort-picker";

function amountWords(group: MerchantGroup): string {
  const low = formatMoney(group.amountLow ?? 0);
  if (group.amountLow === group.amountHigh) return group.count === 1 ? low : `${low} each`;
  return `${low} to ${formatMoney(group.amountHigh ?? 0)}`;
}

function dayWords(group: MerchantGroup): string {
  if (!group.firstDate || !group.lastDate) return "";
  const first = formatShortDate(group.firstDate);
  return group.firstDate === group.lastDate ? first : `${first} to ${formatShortDate(group.lastDate)}`;
}

function facts(group: MerchantGroup): string {
  return [plural(group.count, "charge", "charges"), amountWords(group), dayWords(group)].filter(Boolean).join(" · ");
}

// #904: the rule Always makes would also file these, said before the pick; empty with no overlap.
function breadthLines(group: MerchantGroup): string[] {
  const lines: string[] = [];
  const other = group.otherMatches ?? 0;
  if (other > 0) {
    const like = group.examples?.length ? `, like ${quoteExamples(group.examples)}` : "";
    lines.push(`<p data-testid="uncategorized-merchant-breadth">${escapeHtml(`Also matches ${plural(other, "other transaction", "other transactions")}${like}.`)}</p>`);
  }
  const names = group.alsoMatches ?? [];
  if (names.length > 0) {
    const more = names.length > OVERLAP_NAMES_SHOWN ? ` and ${names.length - OVERLAP_NAMES_SHOWN} more` : "";
    const words = `Review first: it also covers ${quoteExamples(names.slice(0, OVERLAP_NAMES_SHOWN))}${more}.`;
    lines.push(`<p class="merchant-review" data-testid="uncategorized-merchant-overlap">${escapeHtml(words)}</p>`);
  }
  return lines;
}

// A blank description has nothing a rule could match, so its charges are filed by hand only.
function alwaysBox(group: MerchantGroup, index: number): string {
  if (!group.pattern) return "";
  const lines = breadthLines(group);
  const id = `to-sort-breadth-${index}`;
  const described = lines.length > 0 ? ` aria-describedby="${id}"` : "";
  const breadth = lines.length > 0 ? `<div class="merchant-breadth" id="${id}">${lines.join("")}</div>` : "";
  return `<label class="to-sort-always"><input type="checkbox" data-testid="to-sort-always"${described} checked> Always file <b>${escapeHtml(group.pattern)}</b> here</label>${breadth}`;
}

function merchantRow(group: MerchantGroup, index: number): string {
  const name = group.pattern || "No description";
  const icon = `<span class="txn-row-icon" aria-hidden="true">${renderRowIcon("tag")}</span>`;
  const choose = `<button type="button" class="btn btn-primary btn-sm" data-action="to-sort-choose" data-testid="to-sort-choose"
      aria-label="${escapeHtml(`Choose a category for ${name}`)}">Choose category</button>`;
  return `<li class="category-row to-sort-row" data-testid="to-sort-row" data-pattern="${escapeHtml(group.pattern)}" data-ids="${jsonAttr(group.ids ?? [])}">${icon}<div class="category-row-body">
      <span class="category-row-name"><span data-testid="to-sort-name">${escapeHtml(name)}</span> <span class="badge badge-warning">No category</span></span>
      <span class="to-sort-facts" data-testid="to-sort-facts">${escapeHtml(facts(group))}</span>
      ${alwaysBox(group, index)}
      <span class="category-row-actions">${choose}</span>
    </div><div class="category-row-picker-slot"></div></li>`;
}

function scopeLine(scope: ToSortScope): string {
  const every = categoriesPageUrl({ show: "to-sort" });
  return `<p class="to-sort-scope" data-testid="to-sort-scope">Charges from ${escapeHtml(formatShortDate(scope.from))} to ${escapeHtml(formatShortDate(scope.to))}. <a href="${every}" hx-get="${every}" hx-target="#main" hx-push-url="true">Every day</a></p>`;
}

/** The To sort group: its head, an optional scope line, and a row per merchant; nothing when there's nothing to sort */
export function renderToSort(toSort: ToSortData): string {
  if (toSort.groups.length === 0) return "";
  const charges = toSort.groups.reduce((sum, group) => sum + group.count, 0);
  const rows = toSort.groups.map(merchantRow).join("");
  return `<section class="category-section to-sort" data-testid="to-sort" aria-label="To sort">
      <div class="category-group-header" data-testid="to-sort-head"><span class="category-group-title">To sort</span> <span class="category-group-counts"><span class="to-sort-sep" aria-hidden="true">· </span>${plural(toSort.groups.length, "merchant", "merchants")} · ${plural(charges, "charge", "charges")} · Paired transfers aren't counted here</span></div>
      ${toSort.scope ? scopeLine(toSort.scope) : ""}
      <ul class="category-rows">${rows}</ul>
    </section>`;
}

/** One picker the controller copies into the row whose Choose category was pressed */
export function renderToSortPicker(data: Pick<CategoriesPageData, "fileTargets">): string {
  const targets: CategoryWithPath[] = data.fileTargets;
  const options = generateCategoryOptions({ categories: targets, valueBy: "id" });
  return `<template id="${TO_SORT_PICKER_ID}"><div class="txn-row-picker category-picker to-sort-picker" data-testid="to-sort-picker" role="group" aria-label="Choose category">
      <label for="to-sort-category">Category</label>
      <div class="txn-row-picker-list"><select id="to-sort-category" data-testid="to-sort-category" data-searchable="list"><option value="" selected>Pick a category</option>${options}</select></div>
      <button type="button" class="btn btn-primary btn-sm" data-action="to-sort-save" data-testid="to-sort-save">File them</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="to-sort-cancel" data-testid="to-sort-cancel">Cancel</button>
      <p class="txn-row-picker-detail category-picker-error" data-testid="to-sort-error" role="alert" hidden></p>
    </div></template>`;
}

export function getToSortStyles(): string {
  return `
    .to-sort .category-row-body { flex: 1 1 0; }
    .to-sort .category-row-name { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
    .to-sort-facts { color: var(--text-muted); font-size: var(--text-sm); }
    .to-sort-always { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); min-height: var(--target-min); }
    .to-sort-always input { width: 1.1rem; height: 1.1rem; margin: 0; }
    .to-sort .category-row-actions .btn, .to-sort-picker .btn, .category-rule-make { min-height: var(--target-min); }
    .to-sort .merchant-breadth { flex-basis: 100%; color: var(--text-muted); font-size: var(--text-sm); overflow-wrap: anywhere; }
    .to-sort .merchant-breadth p { margin: 0; }
    .to-sort .merchant-review { font-weight: 600; color: var(--text); }
    .to-sort-scope { margin: 0; padding: var(--space-2) var(--space-3); color: var(--text-muted); font-size: var(--text-sm); border-top: 1px solid var(--border); }
    @media (max-width: 767px) {
      .to-sort .category-row-actions { position: static; margin-left: 0; }
      .to-sort .category-row { padding-right: var(--space-3); }
      .to-sort-sep { display: none; }
    }
  `;
}
