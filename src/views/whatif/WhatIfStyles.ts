
const CHANGED_SEGMENT = ["needs", "wants", "savings"]
  .map((key) => `.whatif-split[data-changed="${key}"] .ratio-bar-segment[data-bucket="${key}"]`)
  .join(",\n    ");

export function getWhatIfStyles(): string {
  return `
    .whatif-page { display: flex; flex-direction: column; gap: var(--space-4); max-width: 1400px; margin: 0 auto; padding: var(--space-4); min-width: 0; }
    .whatif-muted { color: var(--text-muted); font-size: var(--text-sm); margin: 0; }
    .whatif-card { background: var(--surface); border: 1px solid transparent; border-radius: var(--card-radius); box-shadow: var(--card-shadow); padding: var(--space-4); min-width: 0; }
    .whatif-section-title { margin: 0 0 var(--space-3); font-size: var(--text-base); }

    .whatif-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
    .whatif-chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; }
    .whatif-bar-label { font-weight: 600; font-size: var(--text-sm); }
    .whatif-bar-end { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .whatif-chip, .whatif-chip:hover:not(:disabled) { background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); }
    .whatif-chip[aria-pressed="true"], .whatif-chip[aria-pressed="true"]:hover { background: var(--accent-tint); color: var(--text); border-color: var(--accent-hover); box-shadow: inset 0 0 0 1px var(--accent-hover); font-weight: 700; }
    .whatif-chip:disabled { color: var(--text-disabled); }
    .whatif-chip-state { font-weight: 400; color: var(--text-muted); }
    .whatif-disabled-reason { font-size: var(--text-xs); color: var(--text-muted); }
    .whatif-phone-pick { display: none; }

    .whatif-answer { margin: 0 0 var(--space-3); font-size: var(--text-lg); font-weight: 700; line-height: 1.35; }
    .whatif-lead-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
    .whatif-splits { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .whatif-splits .whatif-section-title { margin: 0; font-size: var(--text-sm); }
    .whatif-split-name { margin: 0 0 var(--space-1); font-size: var(--text-sm); }
    .whatif-split-change { margin: var(--space-1) 0 0; font-size: var(--text-sm); }
    .whatif-split-none { margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
    .whatif-split .ratio-bar { height: 18px; }
    ${CHANGED_SEGMENT} { box-shadow: inset 0 0 0 3px var(--text); }

    .whatif-compare-wrap { overflow-x: auto; }
    .whatif-compare { width: 100%; border-collapse: collapse; font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .whatif-compare th, .whatif-compare td { padding: var(--space-2); border-top: 1px solid var(--border); text-align: right; vertical-align: top; }
    .whatif-compare thead th { border-top: 0; border-bottom: 2px solid var(--border); vertical-align: bottom; }
    .whatif-compare th[scope="row"], .whatif-compare thead th:first-child { text-align: left; font-weight: 600; }
    .whatif-compare .is-plan { background: var(--surface-sunken); }
    .whatif-col-sub, .whatif-delta { display: block; font-size: var(--text-xs); font-weight: 400; color: var(--text-muted); }
    .whatif-figure { font-weight: 700; }
    .whatif-figure.is-short { color: var(--danger); }
    .whatif-group-row th { padding-top: var(--space-3); text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }

    .whatif-group { padding: 0; overflow: visible; }
    .whatif-group-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
    .whatif-group-name { margin: 0; font-size: var(--text-base); }
    .whatif-group-tools { margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-2); }
    .whatif-state { display: inline-flex; align-items: center; padding: 0 var(--space-2); min-height: 22px; border-radius: 999px; font-size: var(--text-xs); font-weight: 700; background: var(--surface-sunken); color: var(--text); }
    .whatif-state.is-in-plan { background: var(--good-tint); color: var(--good); }
    .whatif-no-lines { padding: var(--space-3) var(--space-4); }
    .whatif-lines #forecast-modal.is-in-place .modal-content { border-radius: 0; }

    .whatif-starter-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--space-3); margin: var(--space-3) 0; }
    .whatif-starter { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); }
    .whatif-starter h3 { margin: 0; font-size: var(--text-base); }
    .whatif-starter p { margin: 0; flex: 1; color: var(--text-muted); font-size: var(--text-sm); }
    .whatif-starter .btn { align-self: flex-start; }
    .whatif-form-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--space-3); }

    @media (min-width: 1000px) {
      .whatif-lead-grid { grid-template-columns: minmax(0, 3fr) minmax(15rem, 2fr); align-items: start; }
    }

    @media (max-width: 767.98px) {
      .whatif-page { padding: var(--space-3) var(--space-2); }
      .whatif-card { padding: var(--space-3); }
      .whatif-group { padding: 0; }
      .whatif-phone-pick { display: inline-flex; }
      .whatif-phone-pick .segment { min-height: 44px; }
      .whatif-chip, .whatif-new, .whatif-more, [data-action="whatif-add-line"], [data-testid="whatif-plan-item-change"] { min-height: 44px; }
      .whatif-group-tools { flex-wrap: wrap; }
      .whatif-bar-end { margin-left: 0; }
      .whatif-bar-end .row-menu-list { left: 0; right: auto; }
      .is-phone-hidden { display: none !important; }
      .whatif-form-row { grid-template-columns: minmax(0, 1fr); }
    }
  `;
}
