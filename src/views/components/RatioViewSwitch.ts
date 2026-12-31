import { RATIO_VIEWS, type RatioView } from "../../models/RatioView";

const LABELS: Record<RatioView, string> = { targets: "Targets", scorecard: "Scorecard", gap: "Gap", columns: "Columns" };

function renderTab(view: RatioView, selected: RatioView): string {
  const on = view === selected;
  return `<button type="button" role="tab" class="lens-tab${on ? " active" : ""}" id="ratio-tab-${view}" aria-controls="ratio-panel-${view}" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-action="show-ratio-view" data-view="${view}" data-testid="ratio-view-${view}">${LABELS[view]}</button>`;
}

function renderPanel(view: RatioView, selected: RatioView, html: string): string {
  return `<div class="ratio-view-panel" role="tabpanel" id="ratio-panel-${view}" aria-labelledby="ratio-tab-${view}" data-view-panel="${view}" data-testid="ratio-panel-${view}"${view === selected ? "" : " hidden"}>${html}</div>`;
}

/** The Ratio card's four views as underline tabs, the one tab rule (#2381), with `menu` at the row's end; public/ratio-view-controller.js switches and saves (#2201) */
export function renderRatioViewSwitch(panels: Record<RatioView, string>, selected: RatioView, menu = ""): string {
  return `<div class="ratio-views" data-controller="ratio-view" data-ratio-view="${selected}">
    <div class="ratio-view-bar">
      <div class="ratio-view-switch lens-tabs" role="tablist" aria-label="Show ratio as" data-testid="ratio-view-switch">${RATIO_VIEWS.map((view) => renderTab(view, selected)).join("")}</div>
      ${menu}
    </div>
    ${RATIO_VIEWS.map((view) => renderPanel(view, selected, panels[view])).join("")}
  </div>`;
}

export function getRatioViewSwitchStyles(): string {
  return `
    .ratio-view-bar { display: flex; align-items: flex-end; gap: var(--space-2); margin: 0 0 var(--space-3); border-bottom: 1px solid var(--border); }
    .ratio-view-switch { display: flex; flex-wrap: nowrap; gap: 2px; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }
    .ratio-view-switch::-webkit-scrollbar { display: none; }
    .ratio-view-switch .lens-tab { padding: 8px 12px; border: 0; border-bottom: 3px solid transparent; margin-bottom: -1px; background: none; font: inherit; color: var(--text-muted); cursor: pointer; white-space: nowrap; }
    .ratio-view-switch .lens-tab:hover { color: var(--accent-hover); }
    .ratio-view-switch .lens-tab.active { color: var(--accent-hover); font-weight: 600; border-bottom-color: var(--accent); }
    .ratio-view-switch .lens-tab:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: -2px; }
    @media (max-width: 767px) { .ratio-view-switch .lens-tab { min-height: 44px; padding: 8px 6px; } }
  `;
}
