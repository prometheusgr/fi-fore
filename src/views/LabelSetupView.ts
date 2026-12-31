import { escapeHtml, wrapWithNavigation } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { createModal } from "./components/Modal";
import type { LabelWithUse } from "../models/Label";

// Setup › Labels: every label with its use, to rename or delete (#2139); public/label-setup-controller.js drives the buttons.
export const LABEL_SETUP_URL = "/api/label-setup";

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function useLine(label: LabelWithUse): string {
  return `${count(label.transactionCount, "transaction", "transactions")} · ${count(label.forecastCount, "plan item", "plan items")}`;
}

function renderRow(label: LabelWithUse): string {
  const name = escapeHtml(label.name);
  return `<li class="label-setup-row" data-testid="label-row" data-label-id="${label.id}" data-label-name="${name}" data-transactions="${label.transactionCount}" data-plan-items="${label.forecastCount}">
      <span class="label-setup-name" data-testid="label-name">${name}</span>
      <span class="label-setup-use">${useLine(label)}</span>
      <span class="label-setup-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="rename" aria-label="Rename ${name}">Rename</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="delete" aria-label="Delete ${name}">Delete</button>
      </span>
    </li>`;
}

// Undo would have to bring back every item's link to the label, so Delete confirms and says what goes.
function renderDeleteDialog(): string {
  return createModal({
    id: "labelDeleteModal",
    title: "Delete label",
    size: "small",
    titleId: "labelDeleteTitle",
    content: `<p data-testid="label-delete-words"></p>`,
    submitButtonText: "Delete label",
    cancelButtonText: "Keep label",
    submitVariant: "danger",
    submitAttributes: { "data-action": "confirm-delete", "data-testid": "label-delete-confirm" },
    attributes: { role: "alertdialog", "aria-modal": "true", "aria-labelledby": "labelDeleteTitle" },
  });
}

function getLabelSetupStyles(): string {
  return `<style>
    .label-setup-list { list-style: none; margin: 0; padding: 0; }
    .label-setup-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--border-color); }
    .label-setup-name { font-weight: 600; overflow-wrap: anywhere; flex: 1 1 12rem; }
    .label-setup-use { color: var(--muted-color); }
    .label-setup-actions { display: flex; gap: var(--space-2); margin-left: auto; }
    .label-setup-form { flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .label-setup-form .form-input { flex: 1 1 12rem; min-width: 0; }
    .label-setup-row > .alert { flex: 1 1 100%; margin: 0; }
  </style>`;
}

export function renderLabelSetupPage(labels: LabelWithUse[]): string {
  const body = labels.length
    ? `<ul class="label-setup-list card" data-testid="label-list">${labels.map(renderRow).join("")}</ul>`
    : `<p class="card" data-testid="label-setup-empty">No labels yet. Add one from a transaction's Edit labels, and it shows up here to rename or delete.</p>`;
  const content = `${getLabelSetupStyles()}
    ${renderPurposeLine("labels")}
    <div data-controller="label-setup" data-testid="labels-setup">${body}${renderDeleteDialog()}</div>
    <script src="/focus-trap.js"></script>
    <script src="/label-setup-controller.js"></script>`;
  return wrapWithNavigation("Labels", content, "labels");
}
