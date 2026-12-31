/** Month › Needs (#2582): Needs' share of an average month, and Try a change, a preview of a need's starter the household can keep as a what-if */

import { NEEDS_CHANGE_KEEP_URL, NEEDS_CHANGE_URL, type NeedsChangeLine, type NeedsChangeOverview, type NeedsChangePreview } from "../../models/NeedsChange";
import type { Scenario } from "../../models/Scenario";
import { whatIfPageUrl } from "../../models/WhatIfPage";
import { escapeHtml, jsonAttr } from "../BaseView";
import { renderSplitBar } from "../components/RatioBar";
import { splitChangeWords } from "../whatif/WhatIfLead";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { whole } from "./monthLabels";

export const NEEDS_CHANGE_SLOT = "needs-change-preview";

const PER: Record<NeedsChangeLine["frequency"], string> = { monthly: "a month", quarterly: "a quarter", yearly: "a year", once: "once" };

function sideOfLine(share: number, line: number): string {
  return share > line ? `${share - line} points over ${line}%` : `within ${line}%`;
}

/** "Needs 65% → 49%", "under the 50% standard from January 2027"; a change under a point reads as Needs holding */
export function needsChangeWords(preview: Pick<NeedsChangePreview, "needs" | "change">): { lead: string; rest: string } {
  if (preview.change) return splitChangeWords(preview.change);
  const share = Math.round(preview.needs.before);
  return { lead: `${preview.needs.bucket} stays at ${share}%`, rest: sideOfLine(share, preview.needs.line) };
}

function leverChip(lever: NeedsChangeOverview["levers"][number]): string {
  const url = `${NEEDS_CHANGE_URL}?${new URLSearchParams({ key: lever.key }).toString()}`;
  return `<button type="button" class="btn btn-secondary btn-sm needs-change-chip" data-action="needs-change-pick" data-key="${escapeHtml(lever.key)}" aria-pressed="false" aria-controls="${NEEDS_CHANGE_SLOT}" hx-get="${escapeHtml(url)}" hx-target="#${NEEDS_CHANGE_SLOT}">${escapeHtml(lever.name)}</button>`;
}

/** The Needs card on Month: the share as a fact, then the changes to a need, none chosen */
export function renderNeedsCard(overview: NeedsChangeOverview | null | undefined): string {
  if (!overview) return "";
  const { needs, levers } = overview;
  const reading = `${escapeHtml(needs.bucket)} ${needs.share}% of money in, an average month of the plan ahead: ${sideOfLine(needs.share, needs.line)}.`;
  const overLine = needs.share > needs.line;
  return `<section class="card month-card needs-change" data-testid="needs-change" aria-labelledby="needs-change-title">
    <div class="month-card-head"><h2 class="month-card-title" id="needs-change-title">${escapeHtml(needs.bucket)}</h2><span class="month-card-note">the plan's next 12 months</span></div>
    <p class="month-sentence" data-testid="needs-change-reading">${reading}</p>${overLine ? `
    <div class="needs-change-levers" role="group" aria-labelledby="needs-change-label">
      <h3 class="needs-change-label" id="needs-change-label">Try a change</h3>
      <div class="needs-change-chips">${levers.map(leverChip).join("")}</div>
    </div>
    <div id="${NEEDS_CHANGE_SLOT}" class="needs-change-slot" data-testid="needs-change-slot"></div>` : ""}
  </section>`;
}

function stopLine(line: NeedsChangeLine): string {
  return `<li>${escapeHtml(line.label)} <span class="needs-change-figure">${whole(line.amount)} ${PER[line.frequency]}</span></li>`;
}

function inputField(line: NeedsChangeLine): string {
  const id = `needs-change-amount-${line.index}`;
  const value = line.amount === 0 ? "" : String(line.amount);
  return `<div class="needs-change-field">
      <label for="${id}">${escapeHtml(line.label)}, ${PER[line.frequency]}</label>
      <span class="needs-change-money"><span aria-hidden="true">$</span><input class="form-input" type="number" inputmode="decimal" min="0" step="1" id="${id}" name="amount-${line.index}" value="${escapeHtml(value)}" placeholder="0"></span>
    </div>`;
}

function barRow(label: string, preview: NeedsChangePreview, split: NeedsChangePreview["split"]["before"]): string {
  const bar = renderSplitBar(split.map((s) => ({ categoryName: s.bucket, targetPercentage: s.line, actualPercentage: s.share ?? 0 })));
  const needs = split.find((s) => s.bucket === preview.needs.bucket);
  return `<div class="needs-change-bar"><span class="needs-change-bar-name">${escapeHtml(label)}</span>${bar}<span class="needs-change-figure">${Math.round(needs?.share ?? 0)}%</span></div>`;
}

/** The figures a change of amount redraws: the sentence and the split before and after */
function renderFigures(preview: NeedsChangePreview): string {
  const open = `<div id="needs-change-figures" class="needs-change-figures" data-testid="needs-change-figures">`;
  if (!preview.entered) return `${open}<p class="needs-change-note">Enter an amount to see Needs from ${escapeHtml(formatMonthDisplay(preview.month, "long"))}.</p></div>`;
  const words = needsChangeWords(preview);
  return `${open}
      <p class="needs-change-fact" data-testid="needs-change-fact"><strong>${escapeHtml(words.lead)}</strong>, ${escapeHtml(words.rest)}</p>
      <p class="needs-change-note">Needs, Wants and Savings, an average month from ${escapeHtml(formatMonthDisplay(preview.month, "long"))}</p>
      ${barRow("The plan as it is", preview, preview.split.before)}
      ${barRow(preview.name, preview, preview.split.after)}
    </div>`;
}

/** Try a change's preview: what the change stops, the amounts it needs, the figures, Keep as what-if and Close; nothing is saved until kept */
export function renderNeedsChangePreview(preview: NeedsChangePreview): string {
  const stops = preview.stops.length
    ? `<p class="needs-change-note">Stops from the plan</p><ul class="needs-change-stops" data-testid="needs-change-stops">${preview.stops.map(stopLine).join("")}</ul>`
    : "";
  const fields = preview.inputs.length
    ? `<div class="needs-change-fields" hx-get="${NEEDS_CHANGE_URL}" hx-trigger="input delay:300ms" hx-include="closest form" hx-target="#needs-change-figures" hx-select="#needs-change-figures" hx-swap="outerHTML">${preview.inputs.map(inputField).join("")}</div>`
    : "";
  return `<form class="needs-change-form" data-testid="needs-change-form" data-key="${escapeHtml(preview.key)}" aria-labelledby="needs-change-name" hx-vals="${jsonAttr({ key: preview.key })}"
      hx-get="${NEEDS_CHANGE_URL}" hx-target="#needs-change-figures" hx-select="#needs-change-figures" hx-swap="outerHTML" hx-disinherit="hx-target hx-select hx-swap">
    <div class="needs-change-head"><h3 class="needs-change-name" id="needs-change-name">${escapeHtml(preview.name)}</h3><span class="needs-change-state">Preview, not saved</span></div>
    <p class="needs-change-note">${escapeHtml(preview.reason)}</p>
    ${stops}${fields}
    <div class="needs-change-alert" data-testid="needs-change-alert"></div>
    <div class="needs-change-live" aria-live="polite">${renderFigures(preview)}</div>
    <div class="needs-change-actions">
      <button type="button" class="btn btn-primary btn-sm" data-testid="needs-change-keep" hx-post="${NEEDS_CHANGE_KEEP_URL}" hx-target="#${NEEDS_CHANGE_SLOT}">Keep as what-if</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="needs-change-close" data-testid="needs-change-close">Close</button>
    </div>
  </form>`;
}

/** After Keep as what-if: where the kept what-if is */
export function renderNeedsChangeKept(scenario: Pick<Scenario, "id" | "name">): string {
  const url = whatIfPageUrl({ compare: [scenario.id], together: false });
  return `<p class="alert alert-success needs-change-kept" data-testid="needs-change-kept" tabindex="-1">Kept as a what-if: ${escapeHtml(scenario.name)}. <a href="${escapeHtml(url)}" hx-get="${escapeHtml(url)}" hx-target="#main" hx-push-url="true">Open it on What-if ›</a></p>`;
}

export function getNeedsChangeStyles(): string {
  return `
    .needs-change-levers { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: var(--space-2) 0; }
    .needs-change-levers .needs-change-label { margin: 0; font-size: var(--text-sm); font-weight: 700; color: var(--text-muted); }
    .needs-change-chips { display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; }
    .needs-change-chip { min-height: var(--target-min); }
    .needs-change-chip, .needs-change-chip:hover:not(:disabled) { background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); }
    .needs-change-chip[aria-pressed="true"], .needs-change-chip[aria-pressed="true"]:hover { background: var(--accent-tint); color: var(--text); border-color: var(--accent-hover); box-shadow: inset 0 0 0 1px var(--accent-hover); font-weight: 700; }
    .needs-change-slot:empty { display: none; }
    .needs-change-form { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); background: var(--surface-sunken); }
    .needs-change-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); }
    .needs-change-form .needs-change-name { margin: 0; font-size: var(--text-base); }
    .needs-change-state { color: var(--text-muted); font-size: var(--text-xs); }
    .needs-change-note { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .needs-change-stops { margin: 0; padding-left: var(--space-4); font-size: var(--text-sm); }
    .needs-change-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--space-2) var(--space-3); }
    .needs-change-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-sm); }
    .needs-change-money { display: flex; align-items: center; gap: var(--space-1); }
    .needs-change-money .form-input { max-width: 10rem; min-height: var(--target-min); background: var(--surface); }
    .needs-change-figures { display: flex; flex-direction: column; gap: var(--space-2); }
    .needs-change-fact { margin: 0; font-size: var(--text-sm); }
    .needs-change-bar { display: grid; grid-template-columns: 10rem minmax(0, 1fr) 3rem; align-items: center; gap: var(--space-2); font-size: var(--text-sm); }
    .needs-change-bar-name { min-width: 0; overflow-wrap: anywhere; }
    .needs-change-figure { font-variant-numeric: tabular-nums; font-weight: 700; text-align: right; }
    .needs-change-stops .needs-change-figure { font-weight: 400; }
    .needs-change-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .needs-change-actions .btn { min-height: var(--target-min); }
    .needs-change-kept { margin: 0; }
    @media (max-width: 767.98px) {
      .needs-change-chip, .needs-change-actions .btn, .needs-change-money .form-input { min-height: 44px; }
      .needs-change-bar { grid-template-columns: minmax(0, 1fr) 3rem; }
      .needs-change-bar .ratio-bar { grid-column: 1 / -1; grid-row: 2; }
    }
    @media print { .needs-change-levers, .needs-change-slot { display: none; } }
  `;
}
