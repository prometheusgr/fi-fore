import type { Account } from "../models/Account";
import type { GoalPreview, GoalRestatement, SavingsGoalView } from "../models/SavingsGoal";
import { MAX_GOAL_NAME_LENGTH } from "../models/SavingsGoal";
import { CATEGORIES_PATH } from "../models/CategoriesPage";
import { escapeHtml, formatMoney, plural, wrapWithNavigation } from "./BaseView";
import { bucketColor } from "./components/BucketColor";
import { createModal } from "./components/Modal";
import { getModalStyles } from "./SharedStyles";
import { addMonths, formatMonthDisplay } from "../utils/dateUtils";

export const GOALS_PAGE_URL = "/api/forecasts/goals";
const SECTION_ID = "savings-goals";

export interface SavingsGoalsData {
  goals: SavingsGoalView[];
  categories: string[];
  accounts: Account[];
  currentMonth: string;
}

interface GoalFormValues {
  name: string;
  amount: string;
  target_month: string;
  category: string | null;
  account_id: number | null;
}

const EMPTY_FORM: GoalFormValues = { name: "", amount: "", target_month: "", category: null, account_id: null };

function getGoalsStyles(): string {
  return `<style>
      .goals-page { display: flex; flex-direction: column; gap: var(--space-3); max-width: 960px; }
      .goals-page p { margin: 0; }
      .goals-intro { color: var(--text-muted); }
      .goals-section { display: flex; flex-direction: column; gap: var(--space-3); }
      .goals-add-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
      .goals-disabled-reason { color: var(--text-muted); font-size: var(--text-sm); }
      .goal-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border); border-radius: 8px; }
      .goal-form .form-group { margin: 0; min-width: 0; }
      .goal-form-footer { flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
      .goal-preview { flex: 1 1 100%; font-variant-numeric: tabular-nums; }
      .goal-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
      .goal-card { border: 1px solid var(--border); border-radius: 8px; padding: var(--space-3); display: flex; flex-direction: column; gap: var(--space-2); }
      .goal-card h2 { font-size: var(--text-lg); margin: 0; }
      .goal-meta { color: var(--text-muted); font-size: var(--text-sm); }
      .goal-bar { height: var(--space-2); background: var(--border); border-radius: 4px; overflow: hidden; }
      .goal-bar-fill { height: 100%; background: ${bucketColor("Savings")}; }
      .goal-facts { display: grid; grid-template-columns: max-content max-content; gap: var(--space-1) var(--space-4); margin: 0; }
      .goal-facts > div { display: contents; }
      .goal-facts dt { color: var(--text-muted); }
      .goal-facts dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
      .goal-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
      .goal-restatement { flex: 1 1 100%; display: flex; flex-direction: column; gap: var(--space-2); }
      .goal-restatement:not(:empty) + .goal-form-footer { display: none; }
      .goal-delete-choices { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
      @media (max-width: 767.98px) {
        .goal-form .form-group { flex: 1 1 100%; }
        .goal-actions .btn, .goal-form-footer .btn { min-height: 44px; }
      }
    </style>`;
}

function option(value: string, label: string, selected: boolean): string {
  return `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
}

function field(id: string, label: string, control: string): string {
  return `<div class="form-group"><label class="form-label" for="${id}">${label}</label>${control}</div>`;
}

// The add form holds back past months; an edit keeps a goal whose month has passed, and its plan item's category.
function formFields(key: string, values: GoalFormValues, data: SavingsGoalsData): string {
  const adding = key === "new";
  const names = values.category && !data.categories.includes(values.category) ? [values.category, ...data.categories] : data.categories;
  const categories = names.map((name) => option(name, name, name === values.category)).join("");
  const accounts = data.accounts.map((account) => option(String(account.id), account.name, account.id === values.account_id)).join("");
  return [
    field(`goal-name-${key}`, "Name", `<input class="form-input" type="text" id="goal-name-${key}" name="name" required maxlength="${MAX_GOAL_NAME_LENGTH}" value="${escapeHtml(values.name)}">`),
    field(`goal-amount-${key}`, "Amount", `<input class="form-input" type="number" id="goal-amount-${key}" name="amount" required min="0.01" step="0.01" inputmode="decimal" value="${escapeHtml(values.amount)}">`),
    field(`goal-month-${key}`, "By", `<input class="form-input" type="month" id="goal-month-${key}" name="target_month" required${adding ? ` min="${data.currentMonth}"` : ""} value="${escapeHtml(values.target_month)}">`),
    field(`goal-category-${key}`, "Category", `<select class="form-input" id="goal-category-${key}" name="category">${categories}</select>`),
    field(`goal-account-${key}`, "Saved in", `<select class="form-input" id="goal-account-${key}" name="account_id">${option("", "Not set", values.account_id === null)}${accounts}</select>`),
  ].join("");
}

function previewSlot(key: string, goalId?: number): string {
  const include = goalId ? ` hx-vals='{"goal_id": ${goalId}}'` : "";
  return `<p class="goal-preview" id="goal-preview-${key}" data-testid="goal-preview" aria-live="polite"
        hx-get="${GOALS_PAGE_URL}/preview" hx-include="closest form" hx-target="this" hx-swap="innerHTML" hx-disabled-elt="unset" hx-trigger="input from:closest form delay:300ms, change from:closest form"${include}></p>`;
}

function renderAddForm(data: SavingsGoalsData): string {
  const values = { ...EMPTY_FORM, category: data.categories[0] ?? null };
  return `<form class="goal-form" id="goal-add-panel" data-testid="goal-add-form" hidden
        hx-post="${GOALS_PAGE_URL}" hx-target="#${SECTION_ID}" hx-swap="outerHTML" hx-disabled-elt="find button[type=submit]">
        ${formFields("new", values, data)}
        ${previewSlot("new")}
        <div class="goal-form-footer">
          <button type="submit" class="btn btn-primary" data-testid="goal-add-submit">Add goal and plan item</button>
          <button type="button" class="btn btn-secondary" data-action="close-add">Cancel</button>
        </div>
      </form>`;
}

function renderAddRow(data: SavingsGoalsData): string {
  if (data.categories.length === 0) {
    return `<div class="goals-add-row">
        <button type="button" class="btn btn-primary" disabled aria-describedby="goals-disabled-reason">+ Add savings goal</button>
        <span class="goals-disabled-reason" id="goals-disabled-reason" data-testid="goals-disabled-reason">No category is in your Savings bucket yet. Set one on <a href="${CATEGORIES_PATH}">Categories</a>.</span>
      </div>`;
  }
  return `<div class="goals-add-row">
        <button type="button" class="btn btn-primary" data-action="toggle-add" aria-expanded="false" aria-controls="goal-add-panel" data-testid="goal-add-toggle">+ Add savings goal</button>
      </div>
      ${renderAddForm(data)}`;
}

function reachedFact(view: SavingsGoalView): string {
  const { status, reachedMonth, planEndMonth } = view.progress;
  if (status === "reached") return "Reached";
  if (status === "no-plan-item") return "No plan item";
  const month = formatMonthDisplay(reachedMonth!);
  return status === "past-plan-end" ? `${month}, after the plan item ends in ${formatMonthDisplay(planEndMonth!)}` : month;
}

function fact(label: string, value: string, testid: string, className = ""): string {
  return `<div><dt>${label}</dt><dd data-testid="${testid}"${className ? ` class="${className}"` : ""}>${value}</dd></div>`;
}

function wholeFact(label: string, amount: number, testid: string): string {
  return `<div><dt>${label}</dt><dd data-testid="${testid}" title="${formatMoney(amount)}">${formatMoney(amount, { whole: true })}</dd></div>`;
}

function renderFacts(view: SavingsGoalView): string {
  const { saved, left, monthlyPace } = view.progress;
  const pace = monthlyPace === null ? "None" : `${formatMoney(monthlyPace)} a month`;
  return `<dl class="goal-facts">
        ${wholeFact("Saved so far", saved, "goal-saved")}
        ${wholeFact("Left", left, "goal-left")}
        ${fact("Plan item", pace, "goal-monthly", monthlyPace === null ? "" : "is-forecast")}
        ${fact("Reached at the plan's pace", escapeHtml(reachedFact(view)), "goal-reached")}
      </dl>`;
}

function renderBar(view: SavingsGoalView): string {
  const { amount, name } = view.goal;
  const share = Math.max(0, Math.min(100, Math.round((view.progress.saved / amount) * 100)));
  return `<div class="goal-bar" role="img" aria-label="${escapeHtml(`${name}: ${share}% saved`)}"><div class="goal-bar-fill" style="width: ${share}%"></div></div>`;
}

function metaLine(view: SavingsGoalView): string {
  const parts = [`${formatMoney(view.goal.amount)} by ${formatMonthDisplay(view.goal.target_month)}`];
  if (view.category) parts.push(view.category);
  if (view.accountName) parts.push(`in ${view.accountName}`);
  return escapeHtml(parts.join(" · "));
}

function renderEditForm(view: SavingsGoalView, data: SavingsGoalsData): string {
  const { goal } = view;
  const values: GoalFormValues = {
    name: goal.name,
    amount: String(goal.amount),
    target_month: goal.target_month,
    category: view.category ?? data.categories[0] ?? null,
    account_id: goal.account_id,
  };
  return `<form class="goal-form" id="goal-edit-${goal.id}" data-testid="goal-edit-form" hidden
        hx-post="${GOALS_PAGE_URL}/${goal.id}" hx-target="#${SECTION_ID}" hx-swap="outerHTML" hx-disabled-elt="find button[type=submit]">
        ${formFields(String(goal.id), values, data)}
        ${previewSlot(String(goal.id), goal.id)}
        <div class="goal-restatement" id="goal-confirm-${goal.id}" data-testid="goal-confirm"></div>
        <div class="goal-form-footer">
          <button type="submit" class="btn btn-primary" data-testid="goal-edit-submit">Save</button>
          <button type="button" class="btn btn-secondary" data-action="close-edit" data-goal-id="${goal.id}">Cancel</button>
        </div>
      </form>`;
}

function renderGoal(view: SavingsGoalView, data: SavingsGoalsData): string {
  const { goal } = view;
  const name = escapeHtml(goal.name);
  return `<li class="goal-card" data-testid="goal" data-goal-id="${goal.id}">
        <h2>${name}</h2>
        <p class="goal-meta">${metaLine(view)}</p>
        ${renderBar(view)}
        ${renderFacts(view)}
        <div class="goal-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-action="toggle-edit" data-goal-id="${goal.id}" aria-expanded="false" aria-controls="goal-edit-${goal.id}" aria-label="Edit ${name}">Edit</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="delete-goal" data-goal-id="${goal.id}" data-goal-name="${name}" aria-label="Delete ${name}">Delete</button>
        </div>
        ${renderEditForm(view, data)}
      </li>`;
}

function renderList(data: SavingsGoalsData): string {
  if (data.goals.length === 0) {
    return `<p class="goals-empty" data-testid="goals-empty">No savings goals yet. A goal takes a name, an amount and a month.</p>`;
  }
  return `<ul class="goal-list" data-testid="goal-list">${data.goals.map((view) => renderGoal(view, data)).join("")}</ul>`;
}

/** The add row and every goal with its progress; re-rendered whole after each change */
export function renderSavingsGoals(data: SavingsGoalsData): string {
  return `<section class="goals-section" id="${SECTION_ID}" data-testid="savings-goals">
      ${renderAddRow(data)}
      ${renderList(data)}
    </section>`;
}

/** The monthly amount the form's values come to, shown before anything is saved */
export function renderGoalPreview(preview: GoalPreview | null): string {
  if (!preview) return "";
  if (preview.monthly === null) return escapeHtml(`Pick a month from ${formatMonthDisplay(preview.firstMonth)} on.`);
  const first = formatMonthDisplay(preview.firstMonth);
  const span = preview.months === 1 ? first : `${first} to ${formatMonthDisplay(addMonths(preview.firstMonth, preview.months - 1))}`;
  return `<strong>${formatMoney(preview.monthly)} a month</strong> for ${plural(preview.months, "month", "months")}, ${escapeHtml(span)}.`;
}

function change(from: string, to: string): string {
  return from === to ? escapeHtml(to) : `${escapeHtml(from)} → ${escapeHtml(to)}`;
}

/** What saving changes on the plan item, with the button that confirms it */
export function renderGoalRestatement(restatement: GoalRestatement, goalId: number): string {
  const { from, to } = restatement;
  const fromMonthly = from.monthly === null ? "None" : formatMoney(from.monthly);
  const fromEnd = from.endMonth ? formatMonthDisplay(from.endMonth) : "No end";
  return `<div data-testid="goal-restatement" role="status">
        <p>Saving changes the plan item:</p>
        <dl class="goal-facts">
          ${fact("A month", change(fromMonthly, formatMoney(to.monthly)), "goal-restated-monthly")}
          ${fact("Ends", change(fromEnd, formatMonthDisplay(to.endMonth)), "goal-restated-end")}
        </dl>
        <input type="hidden" name="confirmed" value="1">
        <div class="goal-form-footer">
          <button type="submit" class="btn btn-primary" data-testid="goal-confirm-update">Update goal and plan item</button>
          <button type="button" class="btn btn-secondary" data-action="close-edit" data-goal-id="${goalId}">Cancel</button>
        </div>
      </div>`;
}

function renderDeleteDialog(): string {
  return createModal({
    id: "goalDeleteModal",
    title: "Delete savings goal",
    titleId: "goalDeleteTitle",
    size: "small",
    showSubmitButton: false,
    cancelAttributes: { "data-action": "cancel-delete" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "goalDeleteTitle", "data-testid": "goal-delete-dialog" },
    content: `
      <p data-testid="goal-delete-name"></p>
      <p>Its plan item can stay in your plan, or go with it.</p>
      <div class="goal-delete-choices">
        <button type="button" class="btn btn-secondary" data-action="confirm-delete" data-plan-item="keep" data-testid="goal-delete-keep">Delete goal, keep plan item</button>
        <button type="button" class="btn btn-danger" data-action="confirm-delete" data-plan-item="remove" data-testid="goal-delete-remove">Delete goal and plan item</button>
      </div>`,
  });
}

/** Savings goals: an amount by a month, planned as one monthly Savings plan item (#2301) */
export function renderSavingsGoalsPage(data: SavingsGoalsData): string {
  const content = `
    ${getGoalsStyles()}
    ${getModalStyles()}
    <div class="goals-page" data-controller="savings-goals" data-error-target="#goals-error" data-testid="goals-page">
      <p class="goals-intro">A goal is an amount by a month. fi-fore works out the amount a month that reaches it and adds it to your plan as a Savings plan item, which reconciles like any other. Saved so far counts the charges reconciled to that plan item.</p>
      <div id="goals-error" data-testid="goals-error"></div>
      ${renderSavingsGoals(data)}
      ${renderDeleteDialog()}
    </div>
    <script src="/savings-goals-controller.js"></script>
  `;
  return wrapWithNavigation("Savings goals", content, "forecasts");
}
