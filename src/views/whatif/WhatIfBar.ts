/** What-if's top bar (#2466): compare chips, Together too, New what-if ▾, and on a phone which what-if shows against the plan */

import type { Scenario } from "../../models/Scenario";
import type { ResolvedScenarioStarter } from "../../models/ScenarioStarter";
import { MAX_COMPARED_WHAT_IFS } from "../../models/WhatIfEffects";
import { whatIfPageUrl, type WhatIfPageData } from "../../models/WhatIfPage";
import { escapeHtml, jsonAttr } from "../BaseView";
import { renderRowMenu, rowMenuItem } from "../components/RowMenu";
import { PLAN_KEY, columnsOf } from "./WhatIfColumns";

const CHECK = `<span aria-hidden="true">✓</span>`;

function navAttributes(url: string): string {
  return `hx-get="${escapeHtml(url)}" hx-target="#main" hx-push-url="true"`;
}

function toggled(compare: number[], id: number): number[] {
  return compare.includes(id) ? compare.filter((c) => c !== id) : [...compare, id];
}

function chip(whatIf: Scenario, data: WhatIfPageData): string {
  const chosen = data.compare.includes(whatIf.id);
  const full = !chosen && data.compare.length >= MAX_COMPARED_WHAT_IFS;
  const url = whatIfPageUrl({ compare: toggled(data.compare, whatIf.id), together: data.together });
  const state = whatIf.is_active ? ` <span class="whatif-chip-state">· in the plan</span>` : "";
  return `<button type="button" class="btn btn-secondary btn-sm whatif-chip" data-testid="whatif-chip" aria-pressed="${chosen}"${full ? ' disabled aria-describedby="whatif-chips-full"' : ` ${navAttributes(url)}`}>${chosen ? `${CHECK} ` : ""}${escapeHtml(whatIf.name)}${state}</button>`;
}

function chips(data: WhatIfPageData): string {
  if (data.whatIfs.length === 0) return "";
  const full = data.compare.length >= MAX_COMPARED_WHAT_IFS && data.whatIfs.length > MAX_COMPARED_WHAT_IFS;
  const reason = full ? `<span class="whatif-disabled-reason" id="whatif-chips-full" data-testid="whatif-chips-disabled-reason">Up to ${MAX_COMPARED_WHAT_IFS} at once: drop one to pick another.</span>` : "";
  return `<div class="whatif-chips" role="group" aria-labelledby="whatif-chips-label">
      <span class="whatif-bar-label" id="whatif-chips-label">Compare with the plan</span>
      ${data.whatIfs.map((w) => chip(w, data)).join("")}
      ${reason}
    </div>`;
}

function togetherToggle(data: WhatIfPageData): string {
  if (data.compare.length < 2) return "";
  const url = whatIfPageUrl({ compare: data.compare, together: !data.together });
  return `<button type="button" class="btn btn-secondary btn-sm whatif-chip" data-testid="whatif-together" aria-pressed="${data.together}" ${navAttributes(url)}>${data.together ? `${CHECK} ` : ""}Together too</button>`;
}

function starterAttributes(starter: ResolvedScenarioStarter): string {
  return `data-action="whatif-new-starter" data-starter-name="${escapeHtml(starter.name)}" data-starter-items="${jsonAttr(starter.items)}" data-starter-opens="${jsonAttr(starter.opens)}"`;
}

function newMenu(starters: ResolvedScenarioStarter[]): string {
  const items = [
    ...starters.map((s) => rowMenuItem(`${starterAttributes(s)} data-testid="whatif-new-starter"`, escapeHtml(s.name))),
    rowMenuItem(`data-action="whatif-new-blank" data-testid="whatif-new-blank"`, "Blank"),
  ];
  return renderRowMenu(items, { html: `+ New what-if <span aria-hidden="true">▾</span>`, className: "btn btn-primary btn-sm whatif-new" });
}

function phonePick(data: WhatIfPageData): string {
  const shown = columnsOf(data).filter((c) => c.key !== PLAN_KEY);
  if (shown.length < 2) return "";
  const buttons = shown
    .map((c) => `<button type="button" class="btn btn-secondary btn-sm segment" data-action="whatif-show" data-col="${escapeHtml(c.key)}" aria-pressed="${!c.phoneHidden}">${escapeHtml(c.label)}</button>`)
    .join("");
  return `<div class="segmented whatif-phone-pick" role="group" aria-label="Against the plan" data-testid="whatif-phone-pick">${buttons}</div>`;
}

export function renderWhatIfBar(data: WhatIfPageData): string {
  return `<div class="whatif-bar" data-testid="whatif-bar">
      ${chips(data)}
      <div class="whatif-bar-end">${togetherToggle(data)}${newMenu(data.starters)}</div>
    </div>
    ${phonePick(data)}`;
}

/** The empty page: one card per starter, and Blank */
export function renderWhatIfStarters(starters: ResolvedScenarioStarter[]): string {
  const cards = starters
    .map(
      (s) => `<div class="whatif-starter" data-testid="whatif-starter">
        <h3>${escapeHtml(s.name)}</h3>
        <p>${escapeHtml(s.reason)}</p>
        <button type="button" class="btn btn-secondary btn-sm" ${starterAttributes(s)} aria-label="Start from ${escapeHtml(s.name)}">Start</button>
      </div>`,
    )
    .join("");
  return `<section class="whatif-card whatif-starters" aria-labelledby="whatif-starters-title" data-testid="whatif-starters">
      <h2 class="whatif-section-title" id="whatif-starters-title">A change, set against your plan</h2>
      <p class="whatif-muted">Start from an event or a change to a need. Lines from your plan come in at their amounts; the rest come in at $0 for you to fill in. Or start blank.</p>
      <div class="whatif-starter-list">${cards}</div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="whatif-new-blank">Start blank</button>
    </section>`;
}
