// Update plan (#2464): the months behind a plan line's number on top of the shared form, and the short choice of a new amount from a month.

import type { PlanLine, UpdatePlanBar, UpdatePlanChoice, UpdatePlanData } from "../../models/PlanItems";
import { escapeHtml, formatMoney } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { planLineTag } from "./PlanRow";

const MINUS = "−";

const shortMonth = (month: string) => formatMonthDisplay(month, "name").slice(0, 3);

const dollars = (amount: number) => formatMoney(Math.abs(amount), { whole: true });

function signed(amount: number): string {
  const whole = Number.isInteger(amount);
  return `${amount < 0 ? MINUS : ""}${formatMoney(Math.abs(amount), { whole })}`;
}

function barMonth(bar: UpdatePlanBar): string {
  return bar.soFar ? `${shortMonth(bar.month)} so far` : shortMonth(bar.month);
}

function driftTag(data: UpdatePlanData): string {
  if (!data.drift) return "";
  const { text } = planLineTag({ item: data.item, status: { kind: "off-plan", drift: data.drift, newAmount: 0 }, monthly: 0 } as PlanLine, data.thisMonth);
  return `<p class="txn-row-tag is-attention update-plan-tag" data-testid="update-plan-tag">${escapeHtml(text)}</p>`;
}

function renderChart(data: UpdatePlanData): string {
  if (!data.bars.length || data.plan === null) return "";
  const plan = data.plan;
  const scale = Math.max(plan, ...data.bars.map((bar) => bar.actual)) || 1;
  const percent = (value: number) => `${((Math.max(value, 0) / scale) * 100).toFixed(1)}%`;
  const words = `${data.label} by month: ${data.bars.map((bar) => `${shortMonth(bar.month)} ${dollars(bar.actual)}${bar.soFar ? " so far" : ""}`).join(", ")}; plan ${dollars(plan)}`;
  const bars = data.bars
    .map(
      (bar) =>
        `<span class="update-plan-bar${bar.soFar ? " is-so-far" : ""}" data-testid="update-plan-bar" style="height:${percent(bar.actual)}"><span class="update-plan-bar-value">${dollars(bar.actual)}</span></span>`,
    )
    .join("");
  const months = data.bars.map((bar) => `<span>${escapeHtml(barMonth(bar))}</span>`).join("");
  return `<figure class="update-plan-chart" data-testid="update-plan-chart">
      <div class="update-plan-area" role="img" aria-label="${escapeHtml(words)}">
        <span class="update-plan-line" style="bottom:${percent(plan)}" aria-hidden="true"><span>plan ${dollars(plan)}</span></span>
        ${bars}
      </div>
      <div class="update-plan-months" aria-hidden="true">${months}</div>
    </figure>`;
}

function choiceWhy(choice: UpdatePlanChoice): string {
  if (choice.key === "charge") return "this charge";
  if (choice.key === "highest") return `the highest month, ${shortMonth(choice.months[0])}`;
  const [first, last] = choice.months;
  return first === last ? `the ${shortMonth(first)} figure` : `the ${shortMonth(first)}–${shortMonth(last)} average`;
}

function choiceOption(choice: UpdatePlanChoice, checked: boolean): string {
  return `<label class="update-plan-option"><input type="radio" name="update_choice" value="${choice.key}" data-amount="${choice.amount}"${checked ? " checked" : ""}> <span class="update-plan-amount">${signed(choice.amount)} a month</span> <span class="update-plan-why">${escapeHtml(choiceWhy(choice))}</span></label>`;
}

function otherOption(data: UpdatePlanData): string {
  const direction = data.item.amount < 0 ? "money out" : "money in";
  return `<div class="update-plan-option update-plan-other">
      <label><input type="radio" name="update_choice" value="other"${data.choices.length ? "" : " checked"}> Another amount</label>
      <input class="form-input" type="number" id="update-plan-other" name="update_other" min="0" step="0.01" inputmode="decimal" value="${Math.abs(data.otherAmount)}" aria-label="Another amount, a month, ${direction}">
      <span class="update-plan-why">a month, ${direction}</span>
    </div>`;
}

/** What the months before the start keep: the line's start month when it starts on or after it */
export function keepsWords(item: UpdatePlanData["item"], from: string): string {
  if (item.target_month && item.target_month >= from) return `It starts in ${formatMonthDisplay(item.target_month)}, so the whole line takes the new amount.`;
  return `Months before ${formatMonthDisplay(from)} keep ${item.amount < 0 ? MINUS : ""}${formatMoney(Math.abs(item.amount))}.`;
}

function startingField(data: UpdatePlanData): string {
  return `<div class="form-group update-plan-from">
      <label class="form-label" for="update-plan-from">Starting</label>
      <input class="form-input" type="month" id="update-plan-from" name="update_from" value="${escapeHtml(data.from)}" required>
      <small class="form-help" data-testid="update-plan-keeps">${escapeHtml(keepsWords(data.item, data.from))}</small>
    </div>`;
}

// A one-time line has no months to keep, so it changes as a whole, as its form saves it.
export function renderUpdatePlanSection(data: UpdatePlanData): string {
  const sign = data.item.amount < 0 ? -1 : 1;
  const once = data.item.frequency === "once";
  const options = data.choices.map((choice, index) => choiceOption(choice, index === 0)).join("");
  return `<div class="update-plan" data-testid="update-plan" data-line-sign="${sign}" data-line-amount="${data.item.amount}" data-starts="${escapeHtml(data.item.target_month ?? "")}"${once ? ' data-once="true"' : ""}>
    ${driftTag(data)}
    ${renderChart(data)}
    <fieldset class="update-plan-choice" data-testid="update-plan-choice">
      <legend>New amount</legend>
      ${options}
      ${otherOption(data)}
    </fieldset>
    ${once ? "" : startingField(data)}
  </div>`;
}

export function getUpdatePlanStyles(): string {
  return `
    .update-plan { display: flex; flex-direction: column; gap: var(--space-3); margin-bottom: var(--space-4); }
    .update-plan-tag { align-self: flex-start; margin: 0; }
    .update-plan-chart { margin: 0; }
    .update-plan-area { position: relative; height: 120px; margin-top: 18px; display: flex; align-items: flex-end; gap: var(--space-3); border-bottom: 1px solid var(--border); }
    .update-plan-bar { position: relative; flex: 1; min-height: 2px; background: var(--accent); border-radius: 4px 4px 0 0; }
    .update-plan-bar.is-so-far { background: var(--accent-tint, transparent); border: 1px dashed var(--accent); border-bottom: 0; box-sizing: border-box; }
    .update-plan-bar-value { position: absolute; bottom: 100%; left: 0; right: 0; text-align: center; font-size: var(--text-xs, 0.75rem); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--text); white-space: nowrap; }
    .update-plan-line { position: absolute; left: 0; right: 0; border-top: 2px dashed var(--text-muted); z-index: 1; pointer-events: none; }
    .update-plan-line span { position: absolute; right: 0; bottom: 2px; font-size: var(--text-xs, 0.75rem); font-style: italic; color: var(--text-muted); background: var(--surface); padding: 0 var(--space-1); }
    .update-plan-months { display: flex; gap: var(--space-3); margin-top: var(--space-1); }
    .update-plan-months span { flex: 1; text-align: center; font-size: var(--text-xs, 0.75rem); color: var(--text-muted); }
    .update-plan-choice { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--space-1); }
    .update-plan-choice legend { padding: 0; margin-bottom: var(--space-1); font-weight: 600; }
    .update-plan-option { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); min-height: 36px; }
    .update-plan-option input[type="radio"] { margin: 0; }
    .update-plan-amount { font-weight: 600; font-variant-numeric: tabular-nums; }
    .update-plan-why { color: var(--text-muted); font-size: var(--text-sm); }
    .update-plan-other label { display: inline-flex; align-items: center; gap: var(--space-2); }
    .update-plan-other .form-input { width: 9rem; }
    .update-plan-from { margin: 0; max-width: 16rem; }
  `;
}
