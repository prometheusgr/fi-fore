// Custom labels (#1141): read-only chips, the chip editor public/labels-editor-controller.js drives, a Transactions row's labels.

import { escapeHtml, jsonAttr } from "../BaseView";
import { LABEL_NAME_MAX_LENGTH, type TransactionLabels } from "../../models/Label";

export const LABEL_SUGGESTIONS_ID = "label-suggestions";

export function renderLabelChips(names: string[]): string {
  return names.map((name) => `<span class="label-chip">${escapeHtml(name)}</span>`).join("");
}

function editorChip(name: string): string {
  return `<li><span class="label-chip">${escapeHtml(name)}<button type="button" class="label-chip-remove" data-action="remove-label" data-label="${escapeHtml(name)}" aria-label="${escapeHtml(`Remove label ${name}`)}">×</button></span></li>`;
}

export interface LabelsEditorOptions {
  inputId: string;
  labels: string[];
}

/** Chips with a remove button each, and a text field that adds one on Enter or comma. */
export function renderLabelsEditor({ inputId, labels }: LabelsEditorOptions): string {
  return `<div class="labels-editor" data-labels-editor data-testid="labels-editor">
      <ul class="labels-editor-chips" data-labels-chips aria-label="Labels added">${labels.map(editorChip).join("")}</ul>
      <input type="text" class="form-input labels-editor-input" id="${escapeHtml(inputId)}" data-labels-input data-testid="labels-editor-input"
        list="${LABEL_SUGGESTIONS_ID}" autocomplete="off" maxlength="${LABEL_NAME_MAX_LENGTH}" placeholder="Type a label, then Enter">
      <input type="hidden" name="labels" value="${jsonAttr(labels)}" data-labels-value>
    </div>`;
}

function labelsDisplay(labels: TransactionLabels): string {
  if (labels.labels.length === 0) return `<span class="labels-none">No labels</span>`;
  const source = labels.inherited ? `<span class="labels-source">from plan</span>` : "";
  return `${renderLabelChips(labels.labels)}${source}`;
}

/** A Transactions row's labels: chips and a pencil, then a closed picker under them. */
export function renderTransactionLabels(transaction: { id: number; description: string }, labels: TransactionLabels): string {
  const id = transaction.id;
  const hidesPlan = labels.ownSet && labels.planLabels.length > 0;
  const planBack = `<button type="button" class="btn btn-secondary btn-sm" data-action="row-plan-labels" data-transaction-id="${id}" data-testid="transaction-labels-plan"${hidesPlan ? "" : " hidden"}>Use plan's labels</button>`;
  return `<div class="transaction-labels" data-testid="transaction-labels" data-transaction-id="${id}" data-labels="${jsonAttr(labels.labels)}">
      <div class="transaction-labels-display" data-labels-display>
        <span class="transaction-labels-chips" data-testid="transaction-labels-chips">${labelsDisplay(labels)}</span>
        <button type="button" class="btn-edit-labels" data-action="row-edit-labels" data-transaction-id="${id}" data-testid="transaction-labels-button"
          aria-label="${escapeHtml(`Change labels of ${transaction.description}`)}" title="Change labels">✏️</button>
      </div>
      <div class="transaction-labels-picker" data-testid="transaction-labels-picker" hidden>
        <label class="transaction-labels-picker-label" for="transaction-labels-input-${id}">Labels</label>
        ${renderLabelsEditor({ inputId: `transaction-labels-input-${id}`, labels: labels.labels })}
        <div class="transaction-labels-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-action="row-save-labels" data-transaction-id="${id}" data-testid="transaction-labels-save">Save</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="row-cancel-labels" data-transaction-id="${id}" data-testid="transaction-labels-cancel">Cancel</button>
          ${planBack}
        </div>
        <div class="alert alert-error" data-testid="transaction-labels-error" role="alert" hidden></div>
      </div>
    </div>`;
}

export function getLabelStyles(): string {
  return `
      .label-chip {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        max-width: 100%;
        padding: 0 var(--space-2);
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--surface-muted);
        color: var(--text);
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }

      .label-chip-remove {
        min-width: var(--target-min);
        min-height: var(--target-min);
        margin-right: calc(-1 * var(--space-2));
        border: 0;
        background: none;
        color: var(--text-muted);
        font: inherit;
        cursor: pointer;
      }

      .label-chip-remove:hover {
        color: var(--text);
      }

      .labels-editor {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
      }

      .labels-editor-chips {
        display: contents;
        list-style: none;
      }

      .labels-editor-chips li {
        display: inline-flex;
        max-width: 100%;
      }

      .labels-editor-input {
        flex: 1 1 12rem;
        min-width: 0;
      }

      .transaction-labels {
        margin-top: var(--space-1);
      }

      .transaction-labels-display {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1);
      }

      .transaction-labels-chips {
        display: contents;
      }

      .labels-none,
      .labels-source {
        color: var(--text-muted);
        font-size: var(--text-sm);
      }

      .btn-edit-labels {
        min-width: var(--target-min);
        min-height: var(--target-min);
        border: 0;
        background: none;
        cursor: pointer;
      }

      .transaction-labels-picker {
        display: grid;
        gap: var(--space-2);
        margin-top: var(--space-2);
      }

      .transaction-labels [hidden] {
        display: none;
      }

      .transaction-labels-picker-label {
        font-size: var(--text-sm);
        font-weight: 600;
      }

      .transaction-labels-actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }
  `;
}
