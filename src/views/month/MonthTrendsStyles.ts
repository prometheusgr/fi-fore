export function getMonthTrendsStyles(): string {
  return `
    .month-tools { display: flex; align-items: center; gap: var(--space-2); padding-bottom: var(--space-2); flex-wrap: wrap; }
    .month-tools .segment[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--surface); }
    .month-more { min-width: var(--target-min); min-height: var(--target-min); font-size: var(--text-lg); line-height: 1; }
    .month-account-types { display: flex; align-items: center; gap: var(--space-2); margin-left: var(--space-2); border-left: 1px solid var(--border); padding-left: var(--space-3); }
    .month-account-check { display: flex; align-items: center; gap: var(--space-1); cursor: pointer; font-size: var(--text-sm); color: var(--text-muted); white-space: nowrap; min-height: var(--target-min); }
    .month-account-check input { cursor: pointer; }
    .month-definition { margin: 0 0 var(--space-3); color: var(--text-muted); font-size: var(--text-sm); }
    .month-status { margin: 0 0 var(--space-3); padding: var(--space-2) var(--space-3); border-radius: var(--card-radius); background: var(--good-tint); color: var(--text); }
    .month-status:focus { outline: 2px solid var(--accent); outline-offset: 2px; }
    .month-card { margin-bottom: var(--space-4); padding: var(--space-4); background: var(--surface); border-radius: var(--card-radius); box-shadow: var(--card-shadow); min-width: 0; }
    .month-card-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); margin-bottom: var(--space-2); }
    .month-card-title { margin: 0; font-size: var(--text-lg); font-weight: 700; color: var(--text); }
    .month-card-note { color: var(--text-muted); font-size: var(--text-xs); }
    .month-card-link { margin-left: auto; font-size: var(--text-sm); color: var(--accent-hover); min-height: var(--target-min); display: inline-flex; align-items: center; }
    .month-sentence { margin: 0 0 var(--space-2); color: var(--text); font-size: var(--text-sm); line-height: 1.4; }
    .month-top { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 0 var(--space-4); }
    .month-side { min-width: 0; }

    .month-ratio-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .month-ratio-row { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: var(--space-2); }
    .month-ratio-row.is-forecast .month-ratio-bar { opacity: 0.55; }
    .month-ratio-month { display: flex; flex-direction: column; line-height: 1.15; }
    .month-name { font-weight: 600; font-size: var(--text-sm); }
    .month-rel { color: var(--text-muted); font-size: var(--text-xs); }
    .month-ratio-bar { position: relative; display: flex; height: 22px; border-radius: 4px; overflow: hidden; background: var(--surface-sunken); }
    .month-ratio-segment { display: flex; align-items: center; justify-content: center; min-width: 0; }
    .month-ratio-share { position: relative; z-index: 1; padding: 0 3px; border-radius: 3px; background: inherit; color: var(--surface); font-size: var(--text-xs); font-weight: 700; font-variant-numeric: tabular-nums; }
    .month-ratio-tick { position: absolute; top: -2px; bottom: -2px; width: 0; border-left: 2px dashed var(--text); opacity: 0.7; }
    .month-ratio-none { color: var(--text-muted); font-size: var(--text-xs); }
    .month-ratio-axis { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: var(--space-2); margin-top: 4px; }
    .month-ratio-axis-track { position: relative; height: 1.2em; }
    .month-ratio-axis-label { position: absolute; transform: translateX(-50%); color: var(--text-muted); font-size: var(--text-xs); white-space: nowrap; }

    .month-key { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: var(--space-2) 0; color: var(--text-muted); font-size: var(--text-xs); }
    .month-key-item { display: inline-flex; align-items: center; gap: 6px; }
    .month-key-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; flex: none; }
    .month-key-line { display: inline-block; width: 16px; height: 0; border-top: 2px solid var(--accent); flex: none; }
    .month-key-line.is-saved { border-top-color: var(--savings); }
    .month-key-line.is-cash { border-top: 2px dashed var(--forecast-color); }

    .month-flows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
    .month-flow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px var(--space-3); align-items: center; }
    .month-flow .month-sentence { grid-column: 1 / -1; margin: 0; }
    .month-flow-head { display: flex; flex-direction: column; }
    .month-flow-label { font-size: var(--text-sm); color: var(--text-muted); }
    .month-flow-figure { font-size: var(--text-lg); font-weight: 700; font-variant-numeric: tabular-nums; }
    .month-flow-plan { font-size: var(--text-sm); font-weight: 400; color: var(--text-muted); }
    .month-spark { display: block; overflow: visible; }

    .month-table-frame { overflow-x: auto; max-width: 100%; border: 1px solid var(--border); border-radius: var(--card-radius); }
    .month-table-frame:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .month-table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .month-table th, .month-table td { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; vertical-align: top; background: var(--surface); }
    .month-table thead th { position: sticky; top: 0; z-index: 1; font-weight: 600; vertical-align: bottom; }
    .month-table .month-row-label { position: sticky; left: 0; z-index: 2; text-align: left; font-weight: 600; min-width: 132px; max-width: 180px; white-space: normal; box-shadow: 1px 0 0 var(--border); }
    .month-table thead .month-row-label { z-index: 3; }
    .month-col-name, .month-col-rel { display: block; }
    .month-col-link { color: inherit; text-decoration: none; }
    .month-col-link:hover .month-col-name { text-decoration: underline; }
    .month-col-rel { color: var(--text-muted); font-size: var(--text-xs); font-weight: 400; }
    .month-table .is-current { background: var(--accent-tint); }
    .month-table .is-forecast { font-style: italic; color: var(--text-muted); opacity: 1; }
    .month-cell-plan { font-size: var(--text-xs); }
    .month-cell-none { color: var(--text-muted); }
    .month-table td.is-over { background: var(--attention-tint); }
    .month-table td.is-under { background: var(--surface-sunken); }
    .month-mark { display: block; font-size: var(--text-xs); color: var(--text-muted); }
    .month-table td.is-over .month-mark { color: var(--attention); }
    .month-money-row th, .month-money-row td { font-weight: 600; }
    .month-money tr:last-child th, .month-money tr:last-child td { border-bottom: 2px solid var(--border-strong); }
    .month-group-row th, .month-group-row td { background: var(--surface-sunken); color: var(--text-muted); font-size: var(--text-xs); padding-top: var(--space-3); }
    .month-group-row .month-row-label { color: var(--text); font-size: var(--text-sm); }
    .month-group-row .month-key-swatch { margin-right: 6px; }
    .month-group-line { font-weight: 400; color: var(--text-muted); font-size: var(--text-xs); }
    .month-category-name { display: block; }
    .month-group-toggle { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-height: var(--target-min); padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: 600; text-align: left; cursor: pointer; }
    .month-group-marker::before { content: "\\25B6"; font-size: 0.7em; color: var(--text-muted); }
    .month-group-toggle[aria-expanded="true"] .month-group-marker::before { content: "\\25BC"; }
    .month-group-drift { display: block; margin-left: calc(0.7em + var(--space-2)); color: var(--attention); font-size: var(--text-xs); font-weight: 400; }
    .month-child-row .month-category-name { padding-left: var(--space-4); font-weight: 400; }
    .month-plan-action { margin-top: 4px; white-space: normal; text-align: left; min-height: var(--target-min); }
    .month-trend-cell .month-spark { display: inline-block; vertical-align: middle; }
    .month-steady { margin-left: 6px; color: var(--text-muted); font-size: var(--text-xs); }
    .month-table .is-highlighted { box-shadow: inset 0 0 0 2px var(--accent); }
    .month-table tr.is-highlighted > * { background: var(--accent-tint); }

    .month-wants-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--space-3) var(--space-4); }
    .month-wants-category { display: flex; flex-direction: column; gap: 4px; padding-top: var(--space-2); border-top: 1px solid var(--border); min-width: 0; }
    .month-wants-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .month-wants-name { font-weight: 700; font-size: var(--text-sm); color: var(--accent-hover); min-height: var(--target-min); display: inline-flex; align-items: center; }
    .month-wants-figure { font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
    .month-wants-share { font-weight: 400; color: var(--text-muted); font-size: var(--text-xs); }
    .month-wants-bar { display: block; height: 6px; border-radius: 3px; background: var(--surface-sunken); overflow: hidden; }
    .month-wants-bar > span { display: block; height: 100%; background: var(--wants); }
    .month-wants-change { margin: 0; color: var(--text-muted); font-size: var(--text-xs); }
    .month-wants-merchants { list-style: none; margin: 0; padding: 0; font-size: var(--text-sm); }
    .month-wants-merchant { display: flex; justify-content: space-between; gap: var(--space-2); padding: 2px 0; }
    .month-wants-merchant > span:first-child { min-width: 0; overflow-wrap: anywhere; }
    .month-wants-merchant.is-other { color: var(--text-muted); }
    .month-wants-amount { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .month-wants-summary { list-style: none; cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
    .month-wants-summary::-webkit-details-marker { display: none; }
    .month-wants-summary .month-wants-name::before { content: "\\25B6"; font-size: 0.7em; margin-right: var(--space-2); color: var(--text-muted); }
    .month-wants-group[open] > .month-wants-summary .month-wants-name::before { content: "\\25BC"; }
    .month-wants-summary .month-wants-change { display: block; }
    .month-wants-children { list-style: none; margin: var(--space-2) 0 0; padding: 0 0 0 var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); }

    .month-overview-frame { position: relative; height: 320px; }
    .month-overview-frame canvas { width: 100% !important; height: 100% !important; }

    @media (max-width: 999.98px) {
      .month-top { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 767.98px) {
      .month-card { padding: var(--space-3); }
      .month-ratio-row, .month-ratio-axis { grid-template-columns: 64px minmax(0, 1fr); }
      .month-table .month-row-label { min-width: 112px; max-width: 132px; }
      .month-overview-frame { height: 240px; }
      .month-card-link { margin-left: 0; }
      .month-account-types { margin-left: 0; border-left: 0; padding-left: 0; }
    }
    @media print {
      .month-tools, .month-plan-action, .month-card-link { display: none; }
      .month-table-frame { overflow: visible; border: 0; }
      .month-card { box-shadow: none; break-inside: avoid; }
    }
  `;
}
