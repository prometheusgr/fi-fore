/** A plan item changes… (#2748): pick one of the plan's items, then whether it stops or changes to a new amount */

import type { WhatIfGroup, WhatIfPlanItemChoice } from "../../models/WhatIfPage";
import { escapeHtml } from "../BaseView";
import { frequencyWords } from "../components/PlanRow";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { signedDollars } from "./WhatIfColumns";

const popoverId = (group: WhatIfGroup) => `whatif-change-${group.scenario.id}`;

function optionText(choice: WhatIfPlanItemChoice): string {
  const often = frequencyWords({ frequency: choice.frequency, interval_months: choice.interval_months, target_month: choice.target_month ?? undefined });
  const until = choice.end_month && choice.frequency !== "once" ? ` · until ${formatMonthDisplay(choice.end_month)}` : "";
  return `${choice.label} · ${signedDollars(choice.amount)} · ${often}${until}`;
}

function itemOptions(choices: WhatIfPlanItemChoice[]): string {
  const byCategory = new Map<string, WhatIfPlanItemChoice[]>();
  choices.forEach((choice) => byCategory.set(choice.category, [...(byCategory.get(choice.category) ?? []), choice]));
  return [...byCategory]
    .map(
      ([category, items]) =>
        `<optgroup label="${escapeHtml(category)}">${items.map((c) => `<option value="${c.id}">${escapeHtml(optionText(c))}</option>`).join("")}</optgroup>`,
    )
    .join("");
}

function changeChoice(value: string, words: string, checked: boolean): string {
  return `<label class="whatif-change-kind-choice"><input type="radio" name="change" value="${value}"${checked ? " checked" : ""} data-testid="whatif-change-${value}"> ${words}</label>`;
}

function renderPopover(group: WhatIfGroup): string {
  const { scenario } = group;
  const id = popoverId(group);
  return `<div class="whatif-popover" id="${id}" role="dialog" aria-modal="true" aria-labelledby="${id}-title" data-testid="whatif-change-popover" hidden>
      <form class="whatif-popover-form" data-change-form data-scenario-id="${scenario.id}" data-name="${escapeHtml(scenario.name)}">
        <h3 class="whatif-popover-title" id="${id}-title">A plan item changes</h3>
        <label class="form-label" for="${id}-item">Plan item</label>
        <select class="form-input" id="${id}-item" name="forecast_id" data-testid="whatif-change-item">${itemOptions(group.planItems)}</select>
        <fieldset class="whatif-change-kind">
          <legend class="form-label">What changes</legend>
          ${changeChoice("stop", "Stops entirely", true)}
          ${changeChoice("amount", "Changes to a new amount", false)}
        </fieldset>
        <p class="whatif-muted">From ${escapeHtml(formatMonthDisplay(scenario.start_month, "long"))}, a line in ${escapeHtml(scenario.name)} sets it against the plan. The plan item itself stays as it is.</p>
        <div class="alert alert-error" data-testid="whatif-plan-error" role="alert" hidden></div>
        <div class="whatif-popover-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-action="whatif-plan-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" data-testid="whatif-change-submit">Add the change</button>
        </div>
      </form>
    </div>`;
}

/** The button beside + Add line and its popover; disabled with the reason when no plan item comes due while it runs */
export function renderPlanItemChange(group: WhatIfGroup): string {
  const name = escapeHtml(group.scenario.name);
  if (group.planItems.length === 0) {
    return `<button type="button" class="btn btn-secondary btn-sm" data-testid="whatif-plan-item-change" aria-describedby="whatif-change-reason-${group.scenario.id}" disabled>A plan item changes…</button>
      <span class="whatif-muted" id="whatif-change-reason-${group.scenario.id}" data-testid="whatif-plan-item-change-disabled-reason">No plan item comes due while it runs.</span>`;
  }
  const id = popoverId(group);
  return `<button type="button" class="btn btn-secondary btn-sm" data-action="whatif-plan-open" data-popover="${id}" aria-haspopup="dialog" aria-expanded="false" aria-controls="${id}" data-testid="whatif-plan-item-change" aria-label="A plan item changes in ${name}">A plan item changes…</button>
      ${renderPopover(group)}`;
}

export function getWhatIfPlanItemChangeStyles(): string {
  return `
    .whatif-change-kind { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
    .whatif-change-kind-choice { display: flex; align-items: center; gap: var(--space-2); }
    @media (max-width: 767.98px) {
      .whatif-change-kind-choice { min-height: 44px; }
    }
  `;
}
