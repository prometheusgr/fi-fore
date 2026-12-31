// Bulk labels (#2727, #2728), bulk category and bucket (#2774): the pinned bar public/bulk-label-controller.js drives.

import { escapeHtml } from "../BaseView";
import { BULK_LABEL_MAX_IDS, LABEL_NAME_MAX_LENGTH } from "../../models/Label";
import type { CategoryWithPath } from "../../models/Category";
import { generateCategoryOptions } from "./CategoryDropdown";

export type BulkKind = "transaction" | "forecast";

export interface BulkBarOptions {
  /** What the rows are, as the bulk-label route names them */
  kind: BulkKind;
  /** Rows on this page */
  pageCount: number;
  /** Rows the filters keep, over every page */
  total: number;
  categories?: CategoryWithPath[];
  ruleCategories?: { id: number; name: string }[];
}

const REGION_LABEL: Record<BulkKind, string> = { transaction: "Selected transactions", forecast: "Selected plan items" };
const SELECT_ALL_LABEL: Record<BulkKind, string> = { transaction: "Select all on this page", forecast: "Select all shown" };

export function renderRowSelect(description: string): string {
  return `<input type="checkbox" class="txn-select" data-action="txn-select-row" aria-label="${escapeHtml(`Select ${description}`)}">`;
}

/** The select-page checkbox, then the bar that shows while something is selected */
export function renderBulkControls({ kind, pageCount, total, categories, ruleCategories }: BulkBarOptions): string {
  if (pageCount === 0) return "";
  const categoryBucket = kind === "transaction" ? renderBulkCategoryBucket(categories ?? [], ruleCategories ?? []) : "";
  return `<div class="txn-bulk" data-controller="bulk-label" data-kind="${kind}" data-testid="txn-bulk" data-total="${total}" data-page-count="${pageCount}" data-max="${BULK_LABEL_MAX_IDS}">
      <div class="txn-select-all">
        <label><input type="checkbox" class="txn-select" data-action="txn-select-page" data-testid="txn-select-page"> ${SELECT_ALL_LABEL[kind]}</label>
      </div>
      <div class="txn-bulk-bar" data-testid="txn-bulk-bar" role="region" aria-label="${REGION_LABEL[kind]}" hidden>
        <span class="txn-bulk-count" data-testid="txn-bulk-count" role="status">0 selected</span>
        <button type="button" class="btn btn-secondary btn-sm" data-action="txn-select-matching" data-testid="txn-select-matching" hidden>Select all ${total} matching</button>
        ${categoryBucket}
        <span class="txn-bulk-sep" aria-hidden="true"></span>
        <label class="txn-bulk-label"><span class="txn-bulk-label-text">Label</span>
          <input type="text" class="form-input" data-testid="txn-bulk-label" list="label-suggestions" autocomplete="off" maxlength="${LABEL_NAME_MAX_LENGTH}" placeholder="Type a label">
        </label>
        <button type="button" class="btn btn-secondary" data-action="txn-bulk-add" data-testid="txn-bulk-add">Add label</button>
        <button type="button" class="btn btn-secondary" data-action="txn-bulk-remove" data-testid="txn-bulk-remove">Remove label</button>
        <button type="button" class="btn btn-secondary" data-action="txn-bulk-clear" data-testid="txn-bulk-clear">Clear</button>
        <div class="alert alert-error txn-bulk-error" data-testid="txn-bulk-error" role="alert" hidden></div>
      </div>
    </div>`;
}

function renderBulkCategoryBucket(categories: CategoryWithPath[], ruleCategories: { id: number; name: string }[]): string {
  const catOptions = generateCategoryOptions({ categories, includeAll: false });
  const bucketOptions = ruleCategories.map((rc) => `<option value="${rc.id}">${escapeHtml(rc.name)}</option>`).join("");
  return `<label class="txn-bulk-field"><span class="txn-bulk-field-text">Category</span>
          <select class="form-input" data-testid="txn-bulk-category">
            <option value="">Choose\u2026</option>${catOptions}
          </select>
        </label>
        <button type="button" class="btn btn-secondary" data-action="txn-bulk-set-category" data-testid="txn-bulk-set-category">Set category</button>
        <label class="txn-bulk-field"><span class="txn-bulk-field-text">Bucket</span>
          <select class="form-input" data-testid="txn-bulk-bucket">
            <option value="">Choose\u2026</option>
            <option value="clear">None (clear)</option>
            ${bucketOptions}
          </select>
        </label>
        <button type="button" class="btn btn-secondary" data-action="txn-bulk-set-bucket" data-testid="txn-bulk-set-bucket">Set bucket</button>`;
}

export function getBulkBarStyles(): string {
  return `
      .txn-select-all { padding: var(--space-1) var(--space-3); font-size: var(--text-sm); color: var(--text-muted); }
      .txn-select-all label { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); cursor: pointer; }
      .txn-select { width: 1.125rem; height: 1.125rem; margin: 0; cursor: pointer; }
      .txn-bulk-bar {
        position: sticky;
        top: calc(var(--space-2) + var(--rule-offer-height, 0px));
        z-index: 90;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        margin: 0 0 var(--space-2);
        padding: var(--space-2) var(--space-3);
        background: var(--surface);
        border: 1px solid var(--accent);
        border-radius: var(--card-radius);
        box-shadow: var(--card-shadow);
      }
      .txn-bulk-bar[hidden] { display: none; }
      .txn-bulk-count { font-size: var(--text-sm); font-weight: 600; }
      .txn-bulk-label, .txn-bulk-field { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); }
      .txn-bulk-label .form-input { min-height: var(--target-min); box-sizing: border-box; margin: 0; width: 12rem; }
      .txn-bulk-field .form-input { min-height: var(--target-min); box-sizing: border-box; margin: 0; }
      .txn-bulk-bar .btn { min-height: var(--target-min); }
      .txn-bulk-sep { width: 1px; align-self: stretch; background: var(--border); margin: 0 var(--space-1); }
      .txn-bulk-error { flex: 1 1 100%; margin: 0; }
      .txn-row.is-selected { background: var(--accent-tint); }
      @media (max-width: 768px) {
        .txn-bulk-bar .btn, .txn-select-all label { min-height: 44px; }
        .txn-bulk-label { flex: 1 1 100%; }
        .txn-bulk-label .form-input { flex: 1; width: auto; min-height: 44px; }
      }
  `;
}
