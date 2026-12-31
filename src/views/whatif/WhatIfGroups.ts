/** What-if's lines (#2466): each chosen what-if's lines on the compact plan row, its ⋯ menu, and the Rename and dates dialog */

import type { WhatIfGroup, WhatIfPageData } from "../../models/WhatIfPage";
import { escapeHtml, jsonAttr, plural } from "../BaseView";
import { createModal } from "../components/Modal";
import { renderWhatIfLineRow } from "../components/PlanRow";
import { renderRowMenu, rowMenuItem } from "../components/RowMenu";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { renderTakeOutPopover, takeOutMenuAttributes } from "./WhatIfPlan";
import { renderPlanItemChange } from "./WhatIfPlanItemChange";

export const WHAT_IF_DIALOG_ID = "whatif-dialog";

function monthsWords(group: WhatIfGroup): string {
  const { start_month, end_month } = group.scenario;
  return `${formatMonthDisplay(start_month)} → ${end_month ? formatMonthDisplay(end_month) : "ongoing"}`;
}

function groupMenu(group: WhatIfGroup): string {
  const { scenario } = group;
  const id = `data-scenario-id="${scenario.id}" data-name="${escapeHtml(scenario.name)}"`;
  const items = [
    rowMenuItem(`data-action="whatif-rename" data-testid="whatif-rename" data-scenario="${jsonAttr(scenario)}"`, "Rename and dates"),
    rowMenuItem(`data-action="whatif-duplicate" data-testid="whatif-duplicate" ${id}`, "Duplicate"),
    ...(group.plan?.takeOutFrom ? [rowMenuItem(takeOutMenuAttributes(group), "Take out of the plan…")] : []),
    rowMenuItem(`data-action="whatif-delete" data-testid="whatif-delete" ${id}`, "Delete"),
  ];
  return renderRowMenu(items, { html: "⋯", label: `Other actions for ${scenario.name}`, className: "btn btn-secondary btn-sm whatif-more" });
}

function planWords(group: WhatIfGroup): string {
  const { plan } = group;
  if (!plan) return "Trying";
  const from = plan.from ? ` from ${formatMonthDisplay(plan.from)}` : "";
  const until = plan.until ? ` until ${formatMonthDisplay(plan.until)}` : "";
  return `In the plan${from}${until}`;
}

function state(group: WhatIfGroup): string {
  return `<span class="whatif-state${group.plan ? " is-in-plan" : ""}" data-testid="whatif-state">${planWords(group)}</span>`;
}

function lines(group: WhatIfGroup, data: WhatIfPageData): string {
  if (group.lines.length === 0) return `<p class="whatif-muted whatif-no-lines">No lines yet. Add a line to say what changes.</p>`;
  return group.lines.map((line) => renderWhatIfLineRow(line, { month: data.thisMonth, thisMonth: data.thisMonth })).join("");
}

function renderGroup(group: WhatIfGroup, data: WhatIfPageData): string {
  const { scenario } = group;
  return `<section class="whatif-card whatif-group" data-testid="whatif-group" data-scenario-id="${scenario.id}" aria-labelledby="whatif-group-${scenario.id}">
      <header class="whatif-group-head">
        <h2 class="whatif-group-name" id="whatif-group-${scenario.id}">${escapeHtml(scenario.name)}</h2>
        ${state(group)}
        <span class="whatif-muted">${monthsWords(group)} · ${plural(group.lines.length, "line", "lines")}</span>
        <span class="whatif-group-tools">
          <button type="button" class="btn btn-secondary btn-sm" data-action="whatif-add-line" data-testid="whatif-add-line" data-scenario-id="${scenario.id}" data-start-month="${escapeHtml(scenario.start_month)}" aria-label="Add a line to ${escapeHtml(scenario.name)}">+ Add line</button>
          ${renderPlanItemChange(group)}
          ${groupMenu(group)}
          ${renderTakeOutPopover(group, data)}
        </span>
      </header>
      <div class="whatif-lines" data-testid="whatif-lines">${lines(group, data)}</div>
    </section>`;
}

export function renderWhatIfGroups(data: WhatIfPageData): string {
  return data.groups.map((group) => renderGroup(group, data)).join("");
}

function dialogForm(): string {
  return `<form id="whatif-form" class="whatif-form">
      <input type="hidden" name="id">
      <div class="form-group">
        <label class="form-label" for="whatif-name">Name *</label>
        <input class="form-input" type="text" id="whatif-name" name="name" required autocomplete="off" placeholder="e.g., A new car">
      </div>
      <div class="whatif-form-row">
        <div class="form-group">
          <label class="form-label" for="whatif-from">From *</label>
          <input class="form-input" type="month" id="whatif-from" name="start_month" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="whatif-until">Until</label>
          <input class="form-input" type="month" id="whatif-until" name="end_month">
          <small class="form-help">Leave empty if it doesn't end.</small>
        </div>
      </div>
      <div class="alert alert-error" data-testid="whatif-dialog-error" role="alert" hidden></div>
    </form>`;
}

export function renderWhatIfDialog(): string {
  return createModal({
    id: WHAT_IF_DIALOG_ID,
    title: "Rename and dates",
    titleId: "whatif-dialog-title",
    content: dialogForm(),
    submitButtonText: "Save",
    formId: "whatif-form",
    size: "small",
    cancelAttributes: { "data-action": "whatif-dialog-close" },
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": "whatif-dialog-title", "data-testid": "whatif-dialog" },
  });
}
