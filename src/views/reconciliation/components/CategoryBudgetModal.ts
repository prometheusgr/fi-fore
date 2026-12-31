/** Set or edit a category budget from Days (docs/CATEGORY_FORECASTS_DAYS_SPEC.md); public/category-view-controller.js drives it */

import { createModal } from "../../components/Modal";
import { escapeHtml } from "../../BaseView";
import { formatMonthDisplay } from "../../../utils/dateUtils";
import { BUDGET_SEED_LOOKBACK_MONTHS, BudgetSeedSource } from "../../../utils/budgetSeed";
import { CategoryBudget, ownBudgetName, wordList } from "../../../models/Reconciliation";
import { formatBudgetAmount } from "../shared/CategoryBudgetLabel";

export interface CategoryBudgetForm {
  month: string;
  category: string;
  forecastId?: number; // Edit only
  // Spending, positive; null leaves the field empty.
  amount: number | null;
  frequency: string;
  notes?: string;
  seedSource?: BudgetSeedSource;
  // The budget's first month; a new budget starts in the month it is set from.
  startMonth?: string;
  // Subcategories holding their own budget, and what this one covers beside them (#2556).
  nesting?: { heldElsewhere: string[]; covers: string[] };
  // The nearest parent budget a new one could come out of; amount is spending, positive.
  parent?: { category: string; amount: number; frequency: CategoryBudget["frequency"] };
}

const FREQUENCIES = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];

const SEED_HELP: Record<BudgetSeedSource, string> = {
  "this-month": "This month's spending so far",
  average: `Average of the last ${BUDGET_SEED_LOOKBACK_MONTHS} months`,
  none: "No spending yet — enter an amount",
};

function frequencyOptions(selected: string): string {
  return FREQUENCIES.map(
    ({ value, label }) =>
      `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`,
  ).join("");
}

function heldElsewhereOf(form: CategoryBudgetForm): string[] {
  return form.nesting?.heldElsewhere ?? [];
}

function seedHelp(form: CategoryBudgetForm): string {
  if (!form.seedSource) return "";
  const held = heldElsewhereOf(form);
  const leftOut = held.length > 0 && form.seedSource !== "none" ? `, leaving ${wordList(held)} out` : "";
  return SEED_HELP[form.seedSource] + escapeHtml(leftOut);
}

function coversNote(form: CategoryBudgetForm): string {
  const held = heldElsewhereOf(form);
  if (held.length === 0) return "";
  const keeps = held.length === 1 ? `${held[0]} keeps its own budget` : `${wordList(held)} keep their own budgets`;
  const words = `Covers ${form.category} charges no other budget holds: ${wordList(form.nesting!.covers)}. ${keeps}.`;
  return `<p class="form-help" data-testid="category-budget-covers">${escapeHtml(words)}</p>`;
}

// Keep is the default: lowering the parent changes a budget the user didn't open (#2556).
function parentChoice(form: CategoryBudgetForm): string {
  if (!form.parent) return "";
  const name = `${form.parent.category}, other`;
  const radio = (value: string, words: string, checked: boolean) =>
    `<label class="form-choice-option"><input type="radio" name="parent_budget" value="${value}"${checked ? " checked" : ""}> ${escapeHtml(words)}</label>`;
  return `
      <fieldset class="form-group form-choice" data-testid="category-budget-parent">
        <legend class="form-label">${escapeHtml(name)}</legend>
        ${radio("keep", `Keep it at ${formatBudgetAmount({ amount: 0 - form.parent.amount, frequency: form.parent.frequency })}`, true)}
        ${radio("lower", `Lower it by ${form.category}'s amount`, false)}
      </fieldset>`;
}

function content(form: CategoryBudgetForm): string {
  const amount = form.amount === null ? "" : form.amount.toFixed(2);
  const help = seedHelp(form);
  const name = ownBudgetName(form.category, heldElsewhereOf(form));
  const start = formatMonthDisplay(form.startMonth || form.month, "long");
  const forecastId = form.forecastId !== undefined ? ` data-forecast-id="${form.forecastId}"` : "";
  return `
    <form id="category-budget-form" data-action="submit-category-budget" data-month="${escapeHtml(form.month)}"${forecastId} novalidate>
      <input type="hidden" name="category" value="${escapeHtml(form.category)}" />
      <p class="category-budget-modal-category" data-testid="category-budget-category">
        <strong>${escapeHtml(name)}</strong> <span class="form-help">· Starts ${escapeHtml(start)}</span>
      </p>
      ${coversNote(form)}
      <div class="form-group">
        <label class="form-label" for="category-budget-amount">Amount</label>
        <input class="form-input" type="number" id="category-budget-amount" name="amount" data-testid="category-budget-amount"
               inputmode="decimal" step="0.01" min="0.01" placeholder="0.00" value="${amount}" required />
        ${help ? `<small class="form-help" data-testid="category-budget-seed">${help}</small>` : ""}
      </div>
      <div class="form-group">
        <label class="form-label" for="category-budget-frequency">Frequency</label>
        <select class="form-input" id="category-budget-frequency" name="frequency" data-testid="category-budget-frequency">
          ${frequencyOptions(form.frequency)}
        </select>
      </div>
      ${parentChoice(form)}
      <div class="form-group">
        <label class="form-label" for="category-budget-notes">Notes</label>
        <input class="form-input" type="text" id="category-budget-notes" name="notes" data-testid="category-budget-notes"
               value="${escapeHtml(form.notes || "")}" placeholder="Optional" />
      </div>
      <div class="alert alert-error" data-testid="category-budget-error" role="alert" hidden></div>
    </form>`;
}

export function generateCategoryBudgetModal(form: CategoryBudgetForm): string {
  const editing = form.forecastId !== undefined;
  const title = editing
    ? `Edit the ${ownBudgetName(form.category, heldElsewhereOf(form))} budget`
    : `Set a budget for ${form.category}`;
  return createModal({
    id: "category-budget-modal",
    title,
    content: content(form),
    submitButtonText: editing ? "Save" : "Set budget",
    formId: "category-budget-form",
    submitAttributes: { "data-testid": "category-budget-save" },
    cancelAttributes: { "data-action": "close-category-budget" },
    showCloseButton: true,
    size: "small",
    attributes: { "data-testid": "category-budget-modal", role: "dialog", "aria-modal": "true", "aria-label": title },
  });
}
