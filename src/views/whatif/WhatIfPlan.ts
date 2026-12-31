/** What-if's Add to plan… and Take out of the plan… (#2467): a small popover from a month, a sheet on a phone */

import type { SplitChange, WhatIfGroup, WhatIfPageData, WhatIfPlanAdd } from "../../models/WhatIfPage";
import { escapeHtml, plural } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { joinAnd } from "./WhatIfColumns";

interface PlanPopover {
  id: string;
  title: string;
  mode: "add" | "take-out";
  ids: number[];
  // The what-if(s) the notice names.
  noticeName: string;
  months: string[];
  selected: string;
  effect: (month: string) => string;
  submit: string;
}

const monthWords = (month: string) => formatMonthDisplay(month, "long");
const monthSpan = (month: string) => `<span data-month-words>${escapeHtml(monthWords(month))}</span>`;

function monthOptions(months: string[], selected: string): string {
  return months.map((m) => `<option value="${m}"${m === selected ? " selected" : ""}>${escapeHtml(monthWords(m))}</option>`).join("");
}

function renderPlanPopover(p: PlanPopover): string {
  return `<div class="whatif-popover" id="${p.id}" role="dialog" aria-modal="true" aria-labelledby="${p.id}-title" data-testid="whatif-plan-popover" hidden>
      <form class="whatif-popover-form" data-plan-form data-mode="${p.mode}" data-ids="${p.ids.join(",")}" data-notice-name="${escapeHtml(p.noticeName)}">
        <h3 class="whatif-popover-title" id="${p.id}-title">${escapeHtml(p.title)}</h3>
        <label class="form-label" for="${p.id}-month">From</label>
        <select class="form-input" id="${p.id}-month" name="month" data-testid="whatif-plan-month">${monthOptions(p.months, p.selected)}</select>
        <p class="whatif-muted" data-testid="whatif-plan-effect">${p.effect(p.selected)}</p>
        <div class="alert alert-error" data-testid="whatif-plan-error" role="alert" hidden></div>
        <div class="whatif-popover-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-action="whatif-plan-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" data-testid="whatif-plan-submit">${escapeHtml(p.submit)}</button>
        </div>
      </form>
    </div>`;
}

function openerAttributes(popoverId: string): string {
  return `data-action="whatif-plan-open" data-popover="${popoverId}" aria-haspopup="dialog" aria-expanded="false" aria-controls="${popoverId}"`;
}

function splitWords(change: SplitChange | null | undefined): string {
  return change ? ` ${escapeHtml(change.bucket)} goes from ${Math.round(change.before)}% to ${Math.round(change.after)}%.` : "";
}

/** The column's Add to plan… (one what-if) or Add both… (Together), with its popover */
export function renderPlanAdd(key: string, add: WhatIfPlanAdd, data: WhatIfPageData): string {
  const id = `whatif-plan-${key}`;
  const several = add.ids.length > 1;
  const label = several ? (add.ids.length === 2 ? "Add both…" : `Add all ${add.ids.length}…`) : "Add to plan…";
  const names = joinAnd(add.names);
  const counted = `${several ? "their" : "its"} ${plural(add.lines, "line", "lines")}`;
  const popover = renderPlanPopover({
    id,
    title: `Add ${names} to the plan`,
    mode: "add",
    ids: add.ids,
    noticeName: names,
    months: data.planMonths,
    selected: add.from,
    effect: (month) => `Home, Check-in and Trends count ${counted} from ${monthSpan(month)}.${splitWords(data.splitChanges[key])}`,
    submit: several ? (add.ids.length === 2 ? "Add both to the plan" : "Add all to the plan") : "Add to plan",
  });
  return `<div class="whatif-plan-cell"><button type="button" class="btn btn-primary btn-sm whatif-plan-add" data-testid="whatif-plan-add" ${openerAttributes(id)}>${label}</button>${popover}</div>`;
}

/** The ⋯ item for a what-if in the plan */
export function takeOutMenuAttributes(group: WhatIfGroup): string {
  return `${openerAttributes(`whatif-take-out-${group.scenario.id}`)} data-testid="whatif-take-out"`;
}

export function renderTakeOutPopover(group: WhatIfGroup, data: WhatIfPageData): string {
  const takeOutFrom = group.plan?.takeOutFrom;
  if (!takeOutFrom) return "";
  const { scenario } = group;
  return renderPlanPopover({
    id: `whatif-take-out-${scenario.id}`,
    title: `Take ${scenario.name} out of the plan`,
    mode: "take-out",
    ids: [scenario.id],
    noticeName: scenario.name,
    months: data.planMonths,
    selected: takeOutFrom,
    effect: (month) => `Home, Check-in and Trends stop counting it from ${monthSpan(month)}; the months before keep it.`,
    submit: "Take out of the plan",
  });
}

export function getWhatIfPlanStyles(): string {
  return `
    .whatif-plan-row th, .whatif-plan-row td { border-top: 0; }
    .whatif-plan-cell, .whatif-group-tools { position: relative; }
    .whatif-popover {
      position: absolute;
      right: 0;
      bottom: calc(100% + var(--space-2));
      z-index: 30;
      width: 300px;
      padding: var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--card-radius);
      background: var(--surface);
      box-shadow: var(--box-shadow);
      text-align: left;
      white-space: normal;
      font-size: var(--text-sm);
    }
    .whatif-group-tools .whatif-popover { bottom: auto; top: calc(100% + var(--space-2)); }
    .whatif-popover[hidden] { display: none; }
    .whatif-popover-form { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; }
    .whatif-popover-title { margin: 0; font-size: var(--text-base); }
    .whatif-popover .form-label { margin: 0; }
    .whatif-popover-actions { display: flex; justify-content: flex-end; gap: var(--space-2); flex-wrap: wrap; }

    @media (max-width: 767.98px) {
      .whatif-popover, .whatif-group-tools .whatif-popover {
        position: fixed;
        top: auto;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 1000;
        width: auto;
        max-height: 85vh;
        overflow-y: auto;
        padding: var(--space-4);
        border-radius: var(--card-radius) var(--card-radius) 0 0;
        box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.45);
      }
      .whatif-popover .form-input, .whatif-popover-actions .btn, .whatif-plan-add { min-height: 44px; }
      .whatif-popover-actions .btn { flex: 1; }
    }
  `;
}
