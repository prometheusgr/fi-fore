/** Year's page styles (#2485): one column of cards, the chart and the split side by side from 1000px */

export function getYearStyles(): string {
  return `
    .year-page { display: flex; flex-direction: column; gap: var(--space-4); }
    .year-card { background: var(--card-bg); border-radius: var(--card-radius); box-shadow: var(--card-shadow); padding: var(--space-4) var(--space-5); display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .year-subtitle { margin: 0; font-size: var(--text-base); font-weight: 700; }
    .year-muted { color: var(--text-muted); font-size: var(--text-sm); }
    .year-long-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: var(--space-5); align-items: start; }
    .year-chart { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .year-includes { margin: 0; font-size: var(--text-sm); }
    .year-includes a, .year-month-link, .year-trends-link a { color: var(--accent-hover); font-weight: 600; white-space: nowrap; }
    .year-split { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .year-split-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
    .year-split-row { display: grid; grid-template-columns: 3rem minmax(0, 1fr) 5.5rem; gap: var(--space-2); align-items: center; font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .year-split-row .year-split-share, .year-row-split .year-split-share { text-align: right; white-space: nowrap; }
    .year-split-key { margin: 0; }
    .year-split-reading { margin: 0; font-size: var(--text-sm); color: var(--text); }
    .year-chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font-size: var(--text-sm); }
    .year-chip { display: contents; }
    .year-chip-show { display: inline-flex; align-items: center; gap: 6px; min-height: var(--target-min); padding: 0 var(--space-3); border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
    .year-chip-show:hover { border-color: var(--accent); }
    .year-chip-pencil { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .year-chip-edit { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-2); border: 1px solid var(--accent); border-radius: 8px; background: var(--surface); }
    .year-chip-edit[hidden] { display: none; }
    .year-chip-input { width: 5.5rem; }
    .year-chip-error { flex-basis: 100%; }
    .year-chip-error:empty { display: none; }
    .year-own-rates { margin: 0; }
    .year-own-rates a { color: var(--accent-hover); font-weight: 600; }
    .year-debt .years-basis { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .year-savings-leads { margin: 0; padding-top: var(--space-3); border-top: 1px solid var(--border); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .year-card-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3); }
    .year-rows-card { padding-left: 0; padding-right: 0; gap: 0; }
    .year-rows-card .year-card-head { padding: 0 var(--space-5) var(--space-3); }
    .year-rows, .year-months-list { list-style: none; margin: 0; padding: 0; }
    .year-row { border-top: 1px solid var(--border); }
    .year-row-head { display: grid; grid-template-columns: minmax(9rem, 1.2fr) 8rem 8rem minmax(0, 1.4fr); gap: var(--space-3); align-items: center; padding: var(--space-2) var(--space-5); cursor: pointer; }
    .year-row.is-current .year-row-head { background: var(--surface-sunken); }
    .year-row-toggle { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); padding: 0; border: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
    .year-row-words { display: flex; flex-direction: column; }
    .year-row-chevron { width: 0; height: 0; border-style: solid; border-width: 5px 0 5px 7px; border-color: transparent transparent transparent currentColor; transition: transform 0.15s; }
    .year-row-toggle[aria-expanded="true"] .year-row-chevron { transform: rotate(90deg); }
    .year-row-split { display: grid; grid-template-columns: minmax(0, 1fr) 5.5rem; gap: var(--space-2); align-items: center; font-size: var(--text-sm); }
    .year-figure { display: flex; flex-direction: column; align-items: flex-end; text-align: right; font-variant-numeric: tabular-nums; }
    .year-figure-value { font-weight: 700; }
    .year-figure-sub { font-size: var(--text-xs); color: var(--text-muted); }
    .year-months { padding: var(--space-2) var(--space-5) var(--space-3) var(--space-6); background: var(--surface); display: flex; flex-direction: column; gap: var(--space-2); }
    .year-months[hidden] { display: none; }
    .year-answer, .year-plan-note { margin: 0; font-size: var(--text-sm); }
    .year-month { display: grid; grid-template-columns: minmax(8rem, 1.2fr) 6.5rem 7.5rem 7.5rem minmax(0, 1.3fr) auto; gap: var(--space-3); align-items: center; padding: var(--space-2) 0; border-top: 1px solid var(--border); font-size: var(--text-sm); }
    .year-month-blank { padding: var(--space-2) 0; }
    .year-month-name { display: flex; flex-direction: column; gap: 2px; }
    .year-month-split { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; font-size: var(--text-xs); }
    .year-month-split .year-split-share { display: none; }
    .year-tag { display: inline-flex; align-items: center; padding: 0 8px; border-radius: 999px; font-size: var(--text-xs); font-weight: 700; background: var(--surface-sunken); color: var(--text); }
    .year-tag.is-current { background: var(--accent-tint); color: var(--accent-hover); }
    .year-over { color: var(--danger); font-weight: 700; }
    .year-accounts { display: flex; flex-direction: column; gap: var(--space-2); border-top: 1px solid var(--border); padding-top: var(--space-3); min-width: 0; }
    .year-accounts-head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
    .year-accounts-steps { display: inline-flex; gap: var(--space-1); margin-left: auto; }
    .year-accounts-step { min-width: var(--target-min); min-height: var(--target-min); justify-content: center; font-size: var(--text-base); }
    .year-accounts-reading { margin: 0; }
    .year-accounts-note { margin: 0; }
    .year-accounts-tables { overflow-x: auto; }
    .year-accounts-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
    .year-accounts-table th, .year-accounts-table td { text-align: left; padding: var(--space-1) var(--space-2); border-top: 1px solid var(--border); vertical-align: middle; }
    .year-accounts-table thead th { color: var(--text-muted); font-size: var(--text-xs); font-weight: 600; border-top: 0; }
    .year-accounts-table tbody th { font-weight: 600; }
    .year-accounts-table tfoot th, .year-accounts-table tfoot td { font-weight: 700; border-top: 2px solid var(--border-strong); }
    .year-accounts-table .year-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .year-accounts-name { display: inline-flex; align-items: center; gap: var(--space-2); }
    @media (max-width: 999.98px) {
      .year-long-grid { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 767.98px) {
      .year-card { padding: var(--space-3); }
      .year-rows-card .year-card-head { padding: 0 var(--space-3) var(--space-3); }
      .year-row-head { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "toggle worth" "split grew"; padding: var(--space-2) var(--space-3); }
      .year-row-toggle { grid-area: toggle; }
      .year-row-head > .year-figure:nth-of-type(1) { grid-area: worth; }
      .year-row-head > .year-figure:nth-of-type(2) { grid-area: grew; }
      .year-row-split { grid-area: split; }
      .year-months { padding: var(--space-2) var(--space-3); }
      .year-month { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .year-month-name, .year-month-split { grid-column: 1 / -1; }
      .year-month .year-figure { align-items: flex-start; text-align: left; }
      .year-accounts-table th, .year-accounts-table td { padding: var(--space-1); }
      .year-accounts-wide { display: none; }
      .year-month-link { grid-column: 1 / -1; min-height: var(--target-min); display: inline-flex; align-items: center; }
    }
  `;
}
