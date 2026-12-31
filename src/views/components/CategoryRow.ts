/** One compact row per category on Categories (#2477): icon, name, bucket chip with its pencil, charges link, ⋯ */

import type {
  CategoryBucketWords,
  CategoryGroupData,
  CategoryPickerData,
  CategoryRowData,
  CategoryRuleLine,
} from "../../models/CategoriesPage";
import type { CategoryWithPath } from "../../models/Category";
import { FALLBACK_BUCKET } from "../../models/Bucket";
import { escapeHtml } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { assumedBucketTitle } from "./Badges";
import { bucketColor } from "./BucketColor";
import { generateCategoryOptions } from "./CategoryDropdown";
import { renderRowMenu, rowMenuItem } from "./RowMenu";
import { categoryIconFor, renderRowIcon } from "./RowIcons";
import { RULE_EVIDENCE_PROMPT, renderRuleEvidence } from "./RuleEvidence";

const BUCKET_DOT = `<span class="txn-row-bucket-dot" aria-hidden="true"></span>`;

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function categoryTransactionsUrl(name: string): string {
  return `/api/transactions?categoryLeaf=${encodeURIComponent(name)}`;
}

function rowStyle(bucket: CategoryBucketWords): string {
  if (bucket.kind === "income") return "--row-bucket: var(--bucket-other); --row-glyph: var(--text-muted)";
  return `--row-bucket: ${bucketColor(bucket.name, bucket.color)}`;
}

function bucketSource(bucket: Extract<CategoryBucketWords, { kind: "bucket" }>): string {
  if (bucket.inheritedFrom) return ` <span class="txn-row-bucket-source">· from ${escapeHtml(bucket.inheritedFrom)}</span>`;
  if (bucket.assumed) {
    return ` <span class="txn-row-bucket-source" title="${escapeHtml(assumedBucketTitle(bucket.name))}">· assumed</span>`;
  }
  return "";
}

/** The bucket in the shared row's words; income reads Not counted and takes no pencil */
export function categoryBucketChip(row: CategoryRowData): string {
  if (row.bucket.kind === "income") {
    return `<span class="category-row-bucket" data-testid="category-bucket"><span class="txn-row-value is-unset">Not counted</span></span>`;
  }
  const pencil = `<button type="button" class="txn-row-pencil" data-action="category-bucket-edit" data-testid="category-bucket-button"
      aria-label="${escapeHtml(`Change the bucket of ${row.name}`)}">✏️</button>`;
  return `<span class="category-row-bucket" data-testid="category-bucket">${BUCKET_DOT}<span class="txn-row-value">${escapeHtml(row.bucket.name)}</span>${bucketSource(row.bucket)}${pencil}</span>`;
}

function chargesLink(row: CategoryRowData): string {
  if (row.charges === 0) return `<span class="category-row-charges is-unset" data-testid="category-charges">No charges yet</span>`;
  const last = row.lastCharge ? ` · last ${escapeHtml(formatShortDate(row.lastCharge))}` : "";
  const href = categoryTransactionsUrl(row.name);
  return `<a class="category-row-charges" data-testid="category-charges" href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true">${plural(row.charges, "charge", "charges")}${last} ›</a>`;
}

function ruleLine(row: CategoryRowData, rule: CategoryRuleLine): string {
  const how = rule.matchType === "exact" ? "exactly" : "contains";
  const pattern = escapeHtml(rule.pattern);
  const pencil = `<button type="button" class="txn-row-pencil" data-action="category-rule-edit" data-rule-id="${rule.id}" data-testid="category-rule-edit"
      aria-label="${escapeHtml(`Change the rule for ${rule.pattern}`)}">✏️</button>`;
  return `<span class="category-rule-line" data-testid="category-rule-line" data-rule-id="${rule.id}" data-category="${escapeHtml(row.name)}">Rule: ${how} <b>${pattern}</b>${pencil}</span>`;
}

// #2479: the rules that file into a category say so on its row.
function ruleLines(row: CategoryRowData): string {
  if (row.ruleLines.length === 0) return "";
  return `<span class="category-row-rules">${row.ruleLines.map((rule) => ruleLine(row, rule)).join("")}</span>`;
}

// #2480: a merchant that always lands here with no rule; one click makes the rule.
function ruleSuggestion(row: CategoryRowData): string {
  const suggestion = row.ruleSuggestion;
  if (!suggestion) return "";
  const words = `${suggestion.pattern}: ${plural(suggestion.charges, "charge", "charges")}, always here, no rule yet`;
  return `<span class="category-rule-suggestion"><span data-testid="category-rule-suggestion">${escapeHtml(words)}</span>
      <button type="button" class="btn btn-primary btn-sm category-rule-make" data-action="category-rule-make" data-testid="category-rule-make" data-pattern="${escapeHtml(suggestion.pattern)}"
        aria-label="${escapeHtml(`Make a rule: ${suggestion.pattern} files into ${row.name}`)}">Make a rule</button></span>`;
}

function deleteItem(row: CategoryRowData): string {
  if (!row.deleteBlocked) return rowMenuItem(`data-action="category-delete" data-testid="category-delete"`, `${renderRowIcon("ban")} Delete`);
  return rowMenuItem(
    `data-action="category-delete" data-testid="category-delete" aria-disabled="true"`,
    `${renderRowIcon("ban")} Delete <span class="row-menu-reason" data-testid="category-delete-disabled-reason">${escapeHtml(row.deleteBlocked)}</span>`,
  );
}

function rowMenu(row: CategoryRowData): string {
  const merge = row.required ? [] : [rowMenuItem(`data-action="category-merge" data-testid="category-merge"`, `${renderRowIcon("link")} Merge into…`)];
  const rule = row.ruleTarget ? [rowMenuItem(`data-action="category-rule-add" data-testid="category-rule-add"`, `${renderRowIcon("plus")} Add a rule`)] : [];
  const items = [
    rowMenuItem(`data-action="category-rename" data-testid="category-rename"`, `${renderRowIcon("check")} Rename`),
    rowMenuItem(`data-action="category-move" data-testid="category-move"`, `${renderRowIcon("tag")} Move under…`),
    ...merge,
    ...rule,
    deleteItem(row),
  ];
  return renderRowMenu(items, { html: "⋯", label: `Other actions for ${row.name}`, className: "txn-row-more" });
}

function rowAttributes(row: CategoryRowData): string {
  const unused = row.charges === 0 ? " is-unused" : "";
  return `class="category-row${unused}" data-category-id="${row.id}" data-category-name="${escapeHtml(row.name)}" data-parent-id="${row.parentId ?? ""}" style="${rowStyle(row.bucket)}"`;
}

/** A category's row: one line on a desktop, three on a phone */
export function renderCategoryRow(row: CategoryRowData): string {
  const icon = `<span class="txn-row-icon" aria-hidden="true">${renderRowIcon(categoryIconFor(row.name))}</span>`;
  const name = `<span class="category-row-name" data-testid="category-name">${escapeHtml(row.name)}</span>`;
  return `<li ${rowAttributes(row)} data-testid="category-row">${icon}<div class="category-row-body">${name}${categoryBucketChip(row)}${chargesLink(row)}${ruleLines(row)}${ruleSuggestion(row)}<span class="category-row-actions">${rowMenu(row)}</span></div><div class="category-row-picker-slot"></div></li>`;
}

function groupCounts(group: CategoryGroupData): string {
  const counts = [`${group.inUse} in use`];
  if (group.unused > 0) counts.push(`${group.unused} unused`);
  if (group.income) counts.push("not counted in the ratio");
  return counts.join(" · ");
}

// The parent's own charges, said in the row's words, with its own pencil, link and ⋯ (#2477).
function parentLine(parent: CategoryRowData): string {
  return `<div ${rowAttributes(parent)} data-testid="category-parent-line"><div class="category-row-body"><span class="category-parent-words">Charges filed under ${escapeHtml(parent.name)} itself:</span>${categoryBucketChip(parent)}${chargesLink(parent)}${ruleLines(parent)}${ruleSuggestion(parent)}<span class="category-row-actions">${rowMenu(parent)}</span></div><div class="category-row-picker-slot"></div></div>`;
}

/** One group: its parent's path, counts, the parent's own line, then its rows */
export function renderCategoryGroup(group: CategoryGroupData): string {
  const rows = group.rows.map(renderCategoryRow).join("");
  const list = rows ? `<ul class="category-rows">${rows}</ul>` : "";
  return `<details class="category-group" data-testid="category-group" data-group="${escapeHtml(group.key)}" open>
      <summary class="category-group-header"><span class="category-group-title">${escapeHtml(group.title)}</span><span class="category-group-counts">${groupCounts(group)}</span></summary>
      ${group.parent ? parentLine(group.parent) : ""}${list}
    </details>`;
}

function pickerShell(id: string, label: string, control: string, extra = "", save = "Save"): string {
  return `<div class="txn-row-picker category-picker" data-testid="category-picker">
      <label for="${id}">${label}</label>
      ${control}
      <button type="button" class="btn btn-primary btn-sm" data-action="category-picker-save" data-testid="category-picker-save">${save}</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="category-picker-cancel" data-testid="category-picker-cancel">Cancel</button>
      ${extra}
      <p class="txn-row-picker-detail category-picker-error" data-testid="category-picker-error" role="alert" hidden></p>
    </div>`;
}

function clearWords(data: Extract<CategoryPickerData, { field: "bucket" }>): string {
  const effective = data.category.effectiveBucket;
  if (effective?.kind === "bucket" && effective.inheritedFrom) return `Same as ${effective.inheritedFrom} (${effective.name})`;
  return `None of its own (counts as ${FALLBACK_BUCKET}, assumed)`;
}

function bucketPicker(data: Extract<CategoryPickerData, { field: "bucket" }>): string {
  const id = `category-picker-${data.category.id}-bucket`;
  const current = data.category.ruleCategoryId == null ? "" : String(data.category.ruleCategoryId);
  const option = (value: string, name: string) =>
    `<option value="${escapeHtml(value)}"${value === current ? " selected" : ""}>${escapeHtml(name)}</option>`;
  const options = option("", clearWords(data)) + data.buckets.map((b) => option(String(b.id), b.name)).join("");
  const note = data.category.assumed
    ? `<p class="txn-row-picker-detail txn-row-picker-note">fi-fore assumed this bucket. Save keeps it as your choice.</p>`
    : "";
  return pickerShell(id, "Bucket", `<select id="${id}" data-testid="category-picker-select">${options}</select>`, note);
}

function findInTree(categories: CategoryWithPath[], id: number | null | undefined): CategoryWithPath | undefined {
  for (const category of categories) {
    if (category.id === id) return category;
    const found = findInTree(category.children ?? [], id);
    if (found) return found;
  }
  return undefined;
}

function movePicker(data: Extract<CategoryPickerData, { field: "move" }>): string {
  const id = `category-picker-${data.category.id}-move`;
  const parent = findInTree(data.categories, data.category.parent_id)?.name;
  const options = generateCategoryOptions({ categories: data.categories, selectedCategory: parent, valueBy: "id" });
  const select = `<div class="txn-row-picker-list"><select id="${id}" data-testid="category-picker-select" data-searchable="list"><option value="">(Top level)</option>${options}</select></div>`;
  return pickerShell(id, "Move under", select);
}

function renamePicker(data: Extract<CategoryPickerData, { field: "rename" }>): string {
  const id = `category-picker-${data.category.id}-rename`;
  const input = `<input type="text" id="${id}" class="form-input" data-testid="category-picker-input" value="${escapeHtml(data.category.name)}" autocomplete="off">`;
  return pickerShell(id, "Name", input);
}

function listWords(parts: string[]): string {
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function mergeMoves(data: Extract<CategoryPickerData, { field: "merge" }>): string {
  const { charges, planItems, rules } = data.counts;
  const name = escapeHtml(data.category.name);
  const parts = [
    charges > 0 ? plural(charges, "charge", "charges") : "",
    planItems > 0 ? plural(planItems, "plan line", "plan lines") : "",
    rules > 0 ? plural(rules, "rule", "rules") : "",
  ].filter(Boolean);
  const words = parts.length > 0 ? `Moves ${listWords(parts)} there, then removes ${name}.` : `Nothing is filed on ${name}, so it just goes.`;
  return `<p class="txn-row-picker-detail" data-testid="category-merge-moves">${words}</p>`;
}

function mergeChildren(data: Extract<CategoryPickerData, { field: "merge" }>): string {
  const count = data.counts.children;
  if (count === 0) return "";
  const name = escapeHtml(data.category.name);
  const kept = data.keepUnder ? `Where ${name} is now, under ${escapeHtml(data.keepUnder)}` : `At the top level, where ${name} is now`;
  const choice = (value: string, words: string, checked: boolean) =>
    `<label class="txn-row-scope-option"><input type="radio" name="category-merge-children" value="${value}"${checked ? " checked" : ""}> ${words}</label>`;
  return `<fieldset class="txn-row-picker-detail txn-row-scope" data-testid="category-merge-children">
      <legend>Its ${plural(count, "category", "categories")} under it go</legend>
      ${choice("target", "Under the category you pick", true)}${choice("keep", kept, false)}
    </fieldset>`;
}

function mergePicker(data: Extract<CategoryPickerData, { field: "merge" }>): string {
  const id = `category-picker-${data.category.id}-merge`;
  const options = generateCategoryOptions({ categories: data.categories, valueBy: "id" });
  const select = `<div class="txn-row-picker-list"><select id="${id}" data-testid="category-picker-select" data-searchable="list"><option value="" selected>Pick a category</option>${options}</select></div>`;
  return pickerShell(id, `Merge ${escapeHtml(data.category.name)} into`, select, mergeMoves(data) + mergeChildren(data), "Merge");
}

function filesInto(category: CategoryWithPath): string {
  const bucket = category.effectiveBucket?.kind === "bucket" ? ` · ${escapeHtml(category.effectiveBucket.name)}` : "";
  return `<p class="txn-row-picker-detail txn-row-picker-note" data-testid="category-rule-files-into">Files into ${escapeHtml(category.name)}${bucket}</p>`;
}

function ruleCategorySelect(data: Extract<CategoryPickerData, { field: "rule" }>, id: string): string {
  const options = generateCategoryOptions({ categories: data.categories, selectedCategory: data.rule?.category_name, valueBy: "id" });
  return `<label for="${id}">Files into</label>
      <div class="txn-row-picker-list"><select id="${id}" data-testid="category-rule-category" data-searchable="list">${options}</select></div>`;
}

// #770's question, asked in place when an edit's new category would move the rows the rule set.
function ruleMoveChoice(): string {
  return `<fieldset class="txn-row-picker-detail category-rule-move" data-testid="category-rule-move" hidden>
      <legend data-testid="category-rule-move-question"></legend>
      <p class="txn-row-picker-note">Only the charges this rule set move; charges you set by hand stay.</p>
      <button type="button" class="btn btn-primary btn-sm" data-action="category-rule-move" data-rows="move" data-testid="category-rule-move-yes">Change them</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="category-rule-move" data-rows="keep" data-testid="category-rule-move-no">Only new imports</button>
    </fieldset>`;
}

// #2479: a rule is written and tested in place, under the category it files into.
function rulePicker(data: Extract<CategoryPickerData, { field: "rule" }>): string {
  const id = `category-picker-${data.category.id}-rule`;
  const rule = data.rule;
  const label = rule?.match_type === "exact" ? "Exact description" : "Descriptions containing";
  const evidence = data.evidence ? renderRuleEvidence(data.evidence) : RULE_EVIDENCE_PROMPT;
  const where = rule ? ruleCategorySelect(data, `${id}-category`) : filesInto(data.category);
  const remove = rule
    ? `<button type="button" class="btn btn-secondary btn-sm" data-action="category-rule-remove" data-testid="category-rule-remove">Remove rule</button>`
    : "";
  return `<div class="txn-row-picker category-picker category-rule-editor" data-testid="category-picker" data-field="rule" data-rule-id="${rule?.id ?? ""}" data-pattern="${escapeHtml(rule?.pattern ?? "")}" data-category-id="${rule?.category_id ?? data.category.id}" data-category-name="${escapeHtml(rule?.category_name ?? data.category.name)}" role="group" aria-label="${escapeHtml(`${rule ? "Rule" : "New rule"} for ${data.category.name}`)}">
      <label for="${id}">${label}</label>
      <input type="text" id="${id}" class="form-input" data-testid="category-rule-pattern" value="${escapeHtml(rule?.pattern ?? "")}" autocomplete="off" spellcheck="false" placeholder="A merchant's name">
      ${where}
      <p class="txn-row-picker-detail category-rule-evidence" data-testid="category-rule-evidence" aria-live="polite">${evidence}</p>
      ${ruleMoveChoice()}
      <div class="category-rule-actions">
        <button type="button" class="btn btn-primary btn-sm" data-action="category-picker-save" data-testid="category-picker-save">Save rule</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="category-picker-cancel" data-testid="category-picker-cancel">Cancel</button>
        ${remove}
      </div>
      <p class="txn-row-picker-detail category-picker-error" data-testid="category-picker-error" role="alert" hidden></p>
    </div>`;
}

/** The inline picker a row's pencil or ⋯ opens, in the shared row's picker markup */
export function renderCategoryPicker(data: CategoryPickerData): string {
  if (data.field === "rule") return rulePicker(data);
  if (data.field === "bucket") return bucketPicker(data);
  if (data.field === "move") return movePicker(data);
  if (data.field === "merge") return mergePicker(data);
  return renamePicker(data);
}

export function getCategoryRowStyles(): string {
  return `
    .category-groups { display: flex; flex-direction: column; }
    .category-group + .category-group { border-top: 1px solid var(--border); }
    .category-group-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); padding: var(--space-2) var(--space-3); cursor: pointer; background: var(--page-bg); }
    .category-group-title { font-weight: 700; }
    .category-group-counts { color: var(--text-muted); font-size: var(--text-sm); }
    .category-rows { list-style: none; margin: 0; padding: 0; }
    .category-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border-top: 1px solid var(--border); }
    .category-row .txn-row-icon { flex: none; }
    .category-row-body { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
    .category-row-name { font-weight: 700; flex: 1 1 12rem; min-width: 0; overflow-wrap: anywhere; }
    .category-row.is-unused .category-row-name { color: var(--text-unused); font-weight: 400; }
    .category-parent-words { flex: 1 1 12rem; color: var(--text-muted); font-size: var(--text-sm); }
    .category-row-bucket { display: inline-flex; align-items: center; gap: var(--space-1); }
    .category-row-charges { font-size: var(--text-sm); white-space: nowrap; }
    .category-row-charges.is-unset { color: var(--text-muted); }
    .category-row-rules { display: flex; flex-direction: column; min-width: 0; font-size: var(--text-sm); }
    .category-rule-line { display: inline-flex; align-items: center; gap: var(--space-1); min-width: 0; overflow-wrap: anywhere; }
    .category-rule-line b { font-weight: 700; }
    .category-rule-suggestion { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); min-width: 0; font-size: var(--text-sm); overflow-wrap: anywhere; }
    .category-rule-editor > label { font-weight: 700; }
    .category-rule-editor .form-input { flex: 1 1 14rem; min-width: 0; margin: 0; }
    .category-rule-evidence { overflow-wrap: anywhere; }
    .category-rule-move { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: 0; border: 0; }
    .category-rule-move[hidden] { display: none; }
    .category-rule-move legend { padding: 0; font-weight: 700; }
    .category-rule-move .txn-row-picker-note { flex-basis: 100%; margin: 0; }
    .category-rule-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .category-rule-editor .btn { min-height: var(--target-min); }
    .category-row-actions { margin-left: auto; }
    .category-row-picker-slot { flex-basis: 100%; }
    .category-row-picker-slot:empty { display: none; }
    .category-row > .undo-notice { flex-basis: 100%; }
    .row-menu-item[aria-disabled="true"] { color: var(--text-muted); cursor: not-allowed; }
    .row-menu-reason { font-size: var(--text-xs, 0.75rem); color: var(--text-muted); }
    @media (max-width: 767px) {
      .category-row-body { flex-direction: column; align-items: flex-start; }
      .category-row-name, .category-parent-words { flex: none; }
      .category-row-actions { position: absolute; right: var(--space-3); top: var(--space-2); }
      .category-row { position: relative; align-items: flex-start; padding-right: calc(var(--space-3) + 44px); }
    }
  `;
}
