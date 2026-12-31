// One forecast dialog for Add, Edit and Create-from-transaction (#1564); public/forecast-form-controller.js drives it.

import { CategoryWithPath } from "../../models/Category";
import { Scenario } from "../../models/Scenario";
import { escapeHtml } from "../BaseView";
import { generateCategoryOptions } from "./CategoryDropdown";
import { EVERY_N_MONTHS, MAX_INTERVAL_MONTHS, MIN_INTERVAL_MONTHS } from "../../utils/forecastApplicability";
import { createModal } from "./Modal";
import { getLabelStyles, renderLabelsEditor } from "./Labels";
import { getUpdatePlanStyles } from "./UpdatePlanSection";

const AMOUNT_HELP = "Negative for expenses, positive for income";
const PAYS_CARD_HELP = "Optional. This plan item stands in for that card's expected payment.";

export interface ForecastFormOptions {
  categories?: CategoryWithPath[];
  scenarios?: Scenario[];
}

function generateScenarioOptions(scenarios: Scenario[]): string {
  const options = ['<option value="">None (a plan item of its own)</option>'];
  scenarios.forEach((scenario) => {
    const statusIcon = scenario.is_active ? "✓" : "○";
    options.push(`<option value="${scenario.id}">${escapeHtml(`${statusIcon} ${scenario.name}`)}</option>`);
  });
  return options.join("");
}

function newCategoryForm(categories: CategoryWithPath[]): string {
  return `
    ${categories.length ? "" : `<p class="new-category-empty" data-testid="new-category-empty">No categories yet — click + New Category to add one.</p>`}
    <button type="button" class="new-category-toggle" data-testid="new-category-toggle"
      data-action="toggle-new-category" aria-expanded="false" aria-controls="new-category-form">+ New Category</button>
    <div id="new-category-form" class="new-category-form" data-testid="new-category-form" hidden>
      <div class="forecast-row">
        <div class="form-group">
          <label class="form-label" for="new-category-parent">Parent category</label>
          <select class="form-input" id="new-category-parent" data-testid="new-category-parent">
            <option value="">(Top level)</option>
            ${generateCategoryOptions({ categories, valueBy: "id" })}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="new-category-name">Category name *</label>
          <input class="form-input" type="text" id="new-category-name" data-testid="new-category-name" placeholder="e.g., Subscriptions" autocomplete="off">
        </div>
      </div>
      <p class="new-category-status" data-testid="new-category-status" role="status" hidden>Creating category…</p>
      <div class="alert alert-error" data-testid="new-category-error" role="alert" hidden></div>
      <div class="new-category-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-testid="new-category-submit" data-action="submit-new-category">Add</button>
        <button type="button" class="btn btn-secondary btn-sm" data-testid="new-category-cancel" data-action="toggle-new-category">Cancel</button>
      </div>
    </div>`;
}

// Its cards load when the form opens; the controller shows it for cash going out in a household with a card (#2731).
function paysCardField(): string {
  return `
        <div class="form-group" id="forecast-card-group" data-testid="forecast-pays-card" hidden>
          <label class="form-label" for="forecast-card-account-id">Pays card</label>
          <select class="form-input" id="forecast-card-account-id" name="card_account_id">
            <option value="">None</option>
          </select>
          <small class="form-help">${PAYS_CARD_HELP}</small>
        </div>`;
}

function forecastFormBody(categories: CategoryWithPath[], scenarios: Scenario[]): string {
  return `
    <form id="forecast-form">
      <input type="hidden" id="forecast-item-id" name="id">
      <input type="hidden" id="forecast-transaction-id" name="transaction_id">
      <div id="forecast-update" class="forecast-update" data-testid="forecast-update" tabindex="-1" hidden></div>
      <button type="button" class="forecast-all-fields-toggle" data-testid="forecast-all-fields-toggle" data-action="toggle-all-fields" aria-expanded="true" aria-controls="forecast-all-fields" hidden>All fields</button>
      <div id="forecast-all-fields">

      <fieldset class="forecast-fields">
        <legend>Name and category</legend>
        <div class="form-group">
          <label class="form-label" for="forecast-title">Name</label>
          <input class="form-input" type="text" id="forecast-title" name="title" autocomplete="off" placeholder="e.g., Household supplies">
          <small class="form-help">What you call it. Lists show it; blank shows the matching text.</small>
        </div>
        <div class="form-group">
          <label class="form-label" for="forecast-category">Category *</label>
          <select class="form-input" id="forecast-category" name="category" required data-testid="forecast-category-select" data-searchable>
            <option value="">Select a category...</option>
            ${generateCategoryOptions({ categories })}
          </select>
          ${newCategoryForm(categories)}
        </div>
      </fieldset>

      <fieldset class="forecast-fields">
        <legend>Amount and frequency</legend>
        <div class="forecast-row">
          <div class="form-group">
            <label class="form-label" for="forecast-amount">Amount *</label>
            <input class="form-input" type="number" id="forecast-amount" name="amount" step="0.01" required inputmode="decimal" placeholder="-150.00">
            <small class="form-help" id="forecast-amount-help" data-testid="forecast-amount-help">${AMOUNT_HELP}</small>
          </div>
          <div class="form-group">
            <label class="form-label" for="forecast-frequency">Frequency *</label>
            <select class="form-input" id="forecast-frequency" name="frequency" required>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
              <option value="${EVERY_N_MONTHS}">Every few months</option>
              <option value="once">One-time</option>
            </select>
          </div>
        </div>
        <div class="forecast-amount-helper" data-testid="forecast-amount-helper" role="status" hidden></div>
      </fieldset>

      <fieldset class="forecast-fields">
        <legend>Timing</legend>
        <div class="forecast-row">
          <div class="form-group" id="forecast-interval-group" hidden>
            <label class="form-label" for="forecast-interval-months">Repeats every (months) *</label>
            <input class="form-input" type="number" id="forecast-interval-months" name="interval_months" min="${MIN_INTERVAL_MONTHS}" max="${MAX_INTERVAL_MONTHS}" step="1" inputmode="numeric" value="2">
            <small class="form-help">For example 2 for a bill every other month</small>
          </div>
          <div class="form-group" id="forecast-target-month-group">
            <label class="form-label" for="forecast-target-month">Starting month</label>
            <input class="form-input" type="month" id="forecast-target-month" name="target_month">
            <small class="form-help">When this plan item starts</small>
          </div>
          <div class="form-group" id="forecast-end-month-group">
            <label class="form-label" for="forecast-end-month">End month</label>
            <input class="form-input" type="month" id="forecast-end-month" name="end_month">
            <small class="form-help">Optional</small>
          </div>
        </div>
        <p class="form-help forecast-start-lifespan" data-testid="forecast-start-lifespan" hidden></p>
        <p class="form-help forecast-first-seen" data-testid="forecast-first-seen" hidden></p>
        <div class="alert alert-info forecast-start-evidence" data-testid="forecast-start-evidence" role="status" hidden></div>
      </fieldset>

      <fieldset class="forecast-fields">
        <legend>Matching</legend>
        <div class="form-group">
          <label class="form-label" for="forecast-notes">Transaction matching text</label>
          <input class="form-input" type="text" id="forecast-notes" name="notes" autocomplete="off" placeholder="e.g., AMZN MKTP US">
          <small class="form-help">Words the bank's description contains, so a charge matches this plan item.</small>
        </div>
        <div class="forecast-row">
          <div class="form-group">
            <label class="form-label" for="forecast-type">Plan item type *</label>
            <select class="form-input" id="forecast-type" name="forecast_type" required>
              <option value="transaction">Transaction</option>
              <option value="category">Category total</option>
            </select>
            <small class="form-help">Transaction: one expected payment. Category total: a spending target for the whole category.</small>
          </div>
          <div class="form-group">
            <label class="form-label" for="forecast-account-type">Account type *</label>
            <select class="form-input" id="forecast-account-type" name="account_type" required>
              <option value="cash">Cash</option>
              <option value="credit">Credit</option>
              <option value="investment">Investment</option>
            </select>
            <small class="form-help">Only transactions from this kind of account match.</small>
          </div>
        </div>
        ${paysCardField()}
        <div class="form-group" id="forecast-scenario-group"${scenarios.length ? "" : " hidden"}>
          <label class="form-label" for="forecast-scenario">What-if</label>
          <select class="form-input" id="forecast-scenario" name="scenario_id">
            ${generateScenarioOptions(scenarios)}
          </select>
          <small class="form-help">Optional. A line of a what-if counts in the plan only while that what-if is in the plan.</small>
        </div>
      </fieldset>

      <div class="form-group" data-testid="forecast-labels">
        <label class="form-label" for="forecast-labels-input">Labels</label>
        ${renderLabelsEditor({ inputId: "forecast-labels-input", labels: [] })}
        <small class="form-help">Optional. A charge matched to this plan item carries its labels, such as rental-oak-st.</small>
      </div>
      </div>

      <div class="alert alert-error" id="forecast-error" data-testid="forecast-error" role="alert" hidden></div>
    </form>`;
}

function forecastFormStyles(): string {
  return `
    <style>
      .modal.is-in-place { position: static; background: none; z-index: auto; }
      .modal.is-in-place.active { display: block; }
      .modal.is-in-place .modal-content { width: auto; max-width: none; max-height: none; overflow: visible; border-radius: 0; box-shadow: none; border-top: 2px solid var(--accent); border-bottom: 1px solid var(--border); background: var(--surface-sunken); padding: var(--space-4); }

      .forecast-fields {
        border: 0;
        margin: 0 0 var(--space-4);
        padding: 0;
        min-width: 0;
      }

      .forecast-fields legend {
        padding: 0;
        margin-bottom: var(--space-2);
        font-size: var(--text-sm);
        font-weight: 600;
        color: var(--text-muted);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }

      .forecast-row {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0 var(--space-4);
      }

      #forecast-modal [hidden] {
        display: none;
      }

      #forecast-modal .form-actions {
        position: sticky;
        bottom: -30px;
        margin: 0 -30px -30px;
        padding: var(--space-3) 30px;
        background: var(--surface);
        border-top: 1px solid var(--border);
      }

      #forecast-modal textarea.form-input {
        resize: vertical;
        min-height: 80px;
      }

      .forecast-amount-helper {
        margin: 0 0 var(--space-2);
        font-size: var(--text-sm);
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
      }

      .forecast-amount-helper p,
      .forecast-start-evidence p {
        margin: 0 0 var(--space-1);
      }

      .forecast-amount-helper .btn,
      .forecast-start-evidence .btn {
        margin-left: var(--space-2);
      }

      .forecast-first-seen {
        margin: 0 0 var(--space-2);
      }

      .new-category-toggle {
        margin-top: var(--space-2);
        background: none;
        border: none;
        color: var(--accent);
        cursor: pointer;
        font-size: var(--text-sm);
        padding: 0;
      }

      .new-category-toggle:hover {
        text-decoration: underline;
      }

      .new-category-empty,
      .new-category-status {
        margin: var(--space-2) 0 0;
        font-size: var(--text-sm);
        color: var(--text-muted);
      }

      .new-category-form {
        margin-top: var(--space-2);
        padding: var(--space-3);
        border: 1px solid var(--border);
        border-radius: 4px;
      }

      .new-category-actions {
        display: flex;
        gap: var(--space-2);
      }

      @media (max-width: 600px) {
        .forecast-row {
          grid-template-columns: minmax(0, 1fr);
        }
      }

      .forecast-all-fields-toggle {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        min-height: var(--target-min, 44px);
        margin-bottom: var(--space-2);
        background: none;
        border: none;
        padding: 0;
        color: var(--accent);
        font-size: var(--text-sm);
        font-weight: 600;
        cursor: pointer;
      }

      .forecast-all-fields-toggle::before { content: "›"; display: inline-block; transition: transform 0.15s; }
      .forecast-all-fields-toggle[aria-expanded="true"]::before { transform: rotate(90deg); }

      @media (max-width: 767.98px) {
        #forecast-modal.modal:not(.is-in-place) { align-items: flex-end; }
        #forecast-modal:not(.is-in-place) .modal-content { width: 100%; max-width: none; max-height: 92vh; max-height: 92dvh; border-radius: 16px 16px 0 0; padding: var(--space-4) var(--space-4) 0; box-sizing: border-box; }
        #forecast-modal:not(.is-in-place) .form-actions { bottom: 0; margin: 0 calc(-1 * var(--space-4)); padding: var(--space-3) var(--space-4); flex-wrap: wrap; }
        #forecast-modal:not(.is-in-place) .form-actions .btn,
        #forecast-modal .forecast-all-fields-toggle,
        #forecast-modal .update-plan-option { min-height: 44px; }
      }

      ${getUpdatePlanStyles()}

      ${getLabelStyles()}
    </style>`;
}

export function generateForecastForm({ categories = [], scenarios = [] }: ForecastFormOptions = {}): string {
  return `
    ${createModal({
      id: "forecast-modal",
      title: "Add plan item",
      content: forecastFormBody(categories, scenarios),
      submitButtonText: "Save",
      formId: "forecast-form",
      showCloseButton: true,
      size: "large",
      cancelAttributes: { "data-action": "close-forecast-modal" },
      attributes: { "data-testid": "forecast-modal" },
    })}
    ${forecastFormStyles()}`;
}
