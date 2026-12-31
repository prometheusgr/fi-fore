import { paletteDeclarations } from "./palette";

const APP_FONT_DIR = "/fonts/atkinson-hyperlegible-next";
// Google Fonts' latin / latin-ext split: the larger set loads only when a page needs one of its characters.
const LATIN_RANGE = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT_RANGE = "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF";

function fontFace(style: "normal" | "italic", subset: "latin" | "latin-ext", range: string): string {
  const file = `AtkinsonHyperlegibleNext${style === "italic" ? "-Italic" : ""}-${subset}.woff2`;
  return `
      @font-face {
        font-family: 'Atkinson Hyperlegible Next';
        font-style: ${style};
        font-weight: 200 800;
        font-display: swap;
        src: url('${APP_FONT_DIR}/${file}') format('woff2');
        unicode-range: ${range};
      }`;
}

/** The app typeface, bundled under the SIL Open Font License and never fetched from the internet (#2344) */
export function getFontFaces(): string {
  return [
    fontFace("normal", "latin-ext", LATIN_EXT_RANGE),
    fontFace("normal", "latin", LATIN_RANGE),
    fontFace("italic", "latin-ext", LATIN_EXT_RANGE),
    fontFace("italic", "latin", LATIN_RANGE),
  ].join("");
}

/** The :root design tokens; standalone pages without getBaseStyles() include them too */
export function getDesignTokens(): string {
  return `
      :root {
        ${paletteDeclarations("        ")}
        /* Old names alias the palette; views move off them screen by screen (#1250-#1259) */
        --primary-color: var(--accent);
        --accent-color: var(--accent);
        --accent-strong: var(--accent);
        --accent-light: var(--accent);
        --login-accent: var(--accent);
        --balance-color: var(--accent);
        --primary-hover: var(--accent-hover);
        --primary-active: var(--accent-hover);
        --link-color: var(--accent-hover);
        --primary-bg: var(--accent-tint);
        --accent-bg: var(--accent-tint);
        --accent-bg-subtle: var(--accent-tint);
        --accent-bg-strong: var(--accent-tint);
        --info-bg: var(--accent-tint);
        --forecast-bg: var(--accent-tint);
        --progress-bg: var(--accent-tint);
        --forecast-bg-strong: var(--accent-border);
        --progress-border: var(--accent-border);
        --primary-border: var(--accent-border);
        --info-color: var(--info);
        --info-accent: var(--info);
        --progress-text: var(--info);
        --progress-text-soft: var(--info);
        --bg-color: var(--page-bg);
        --surface-muted: var(--page-bg);
        --card-bg: var(--surface);
        --surface-color: var(--surface);
        --border-color: var(--border);
        --progress-border-strong: var(--border-strong);
        --text-color: var(--text);
        --text-strong: var(--text);
        --text-strongest: var(--text);
        --heading-color: var(--text);
        --expense-color: var(--text);
        --income-color: var(--text);
        --secondary-hover: var(--text);
        --code-color: var(--text);
        --muted-color: var(--text-muted);
        --text-soft: var(--text-muted);
        --text-subtle: var(--text-muted);
        --heading-muted: var(--text-muted);
        --secondary-color: var(--text-muted);
        --progress-muted: var(--text-muted);
        --progress-faint: var(--text-muted);
        --progress-gray: var(--text-muted);
        --expense-bar-color: var(--text-muted);
        --text-faint: var(--text-disabled);
        --progress-pending: var(--text-disabled);
        --success-color: var(--good);
        --success-hover: var(--good);
        --success-active: var(--good);
        --success-text: var(--good);
        --success-accent: var(--good);
        --good-color: var(--good);
        --success-bg: var(--good-tint);
        --success-bg-subtle: var(--good-tint);
        --success-bg-faint: var(--good-tint);
        --reconciled-bg-strong: var(--good-tint);
        --success-border: var(--good-border);
        --success-border-soft: var(--good-border);
        --success-accent-light: var(--good-border);
        --warning-color: var(--attention);
        --warning-strong: var(--attention);
        --warning-bg: var(--attention-tint);
        --warning-bg-subtle: var(--attention-tint);
        --warning-highlight: var(--attention-tint);
        --warning-border: var(--attention-border);
        --warning-border-soft: var(--attention-border);
        --danger-color: var(--danger);
        --danger-hover: var(--danger);
        --danger-active: var(--danger);
        --danger-strong: var(--danger);
        --danger-text: var(--danger);
        --bad-color: var(--danger);
        --login-danger: var(--danger);
        --danger-accent-light: var(--danger-border);
        --danger-bg: var(--danger-tint);
        --danger-bg-subtle: var(--danger-tint);
        --warning-accent: var(--attention);
        /* Old values kept until the rollout step that changes their meaning (#1252-#1253) */
        --orange-accent: #ff9800;
        --orange-strong: #fd7e14;
        --orange-hover: #e56b00;
        --orange-active: #cc5c00;
        --orange-deep: #e65100;
        --orange-light: #ffb74d;
        --orange-bg: #fff3e0;
        --orange-bg-faint: #fff9f0;
        --highlight-color: #ffd700;
        --highlight-text: #b8860b;
        --highlight-bg: #fff59d;
        --brand-gradient-start: #667eea;
        --brand-gradient-end: #764ba2;
        --brand-hover: #5568d3;
        --purple-color: #7b1fa2;
        --purple-strong: #6a1b9a;
        --purple-bg: #f3e5f5;
        --tax-color: #9c27b0;
        --net-color: var(--orange-accent);
        --chart-1: #ff6384;
        --chart-2: #36a2eb;
        --chart-3: #ffce56;
        --chart-4: #4bc0c0;
        --chart-5: #9966ff;
        --chart-6: #ff9f40;
        --forecast-color: #6384ff;
        --primary-focus-shadow: 0 0 0 0.2rem rgba(25,118,210,0.25);
        --card-radius: 8px;
        --card-padding: 25px;
        --box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        --card-shadow: 0 1px 3px var(--border-strong);
        --space-1: 4px;
        --space-2: 8px;
        --space-3: 12px;
        --space-4: 16px;
        --space-5: 24px;
        --space-6: 32px;
        --text-xs: 0.75rem;
        --text-sm: 0.875rem;
        --text-base: 1rem;
        --text-lg: 1.125rem;
        --text-xl: 1.25rem;
        --font-mono: 'SF Mono', 'Monaco', 'Cascadia Code', monospace;
        --font-sans: 'Atkinson Hyperlegible Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        --chart-grid: rgba(0, 0, 0, 0.05);
        --chart-grid-strong: rgba(0, 0, 0, 0.3);
        --chart-forecast-zone: rgba(200, 200, 200, 0.1);
        --chart-forecast-label: rgba(100, 100, 100, 0.5);
        /* WCAG 2.5.8 asks 24px; 32px leaves margin between side-by-side targets in dense tables */
        --target-min: 32px;
      }
      /* Safari < 16.2 and Firefox < 113 lack color-mix(); they keep the --border-strong shadow above */
      @supports (color: color-mix(in srgb, red, blue)) {
        :root {
          --card-shadow: 0 1px 3px color-mix(in srgb, var(--text) 12%, transparent);
        }
      }
      /* WCAG 2.5.5 and platform touch guidance; server mode runs on phones */
      @media (pointer: coarse) {
        :root {
          --target-min: 44px;
        }
      }
  `;
}

/** Base styles used across all views */
export function getBaseStyles(): string {
  return `
    <style>
      ${getFontFaces()}
      ${getDesignTokens()}
      /* Reset and base styles */
      * {
        box-sizing: border-box;
      }

      /* Display rules like .btn's inline-flex would otherwise beat the hidden attribute. */
      [hidden] {
        display: none !important;
      }

      body {
        font-family: var(--font-sans);
        /* The font's default figures are proportional; tabular keeps money columns aligned, as the system font did */
        font-variant-numeric: tabular-nums;
        line-height: 1.5;
        color: var(--text-color);
        background-color: var(--ground);
        margin: 0;
        padding: 0;
      }

      button, input, select, textarea {
        font-family: inherit;
      }

      /* Typography */
      h1, h2, h3, h4, h5, h6 {
        color: var(--text-color);
        font-weight: 600;
        margin: 0 0 1rem 0;
      }

      h2 {
        font-size: 1.8em;
      }

      h3 {
        font-size: 1.3em;
      }

      h4 {
        font-size: 1.1em;
      }

      p {
        margin: 0 0 1rem 0;
        line-height: 1.5;
      }

      a {
        color: var(--link-color);
      }

      /* Layout containers */
      .page-section {
        max-width: 1200px;
        margin: 0 auto;
      }

      .section-header {
        text-align: center;
        margin-bottom: 30px;
        padding-bottom: 15px;
        border-bottom: 1px solid var(--border-color);
      }

      .section-description {
        color: var(--muted-color);
        font-size: 1em;
        margin: 0;
        line-height: 1.5;
      }

      /* Card component */
      .card {
        background: var(--card-bg);
        border-radius: var(--card-radius);
        padding: var(--card-padding);
        box-shadow: var(--card-shadow);
        margin-bottom: 20px;
        border: 1px solid transparent;
      }

      .card h3 {
        margin-top: 0;
        margin-bottom: 20px;
      }

      /* Responsive design */
      @media (max-width: 768px) {
        .card {
          padding: 20px;
        }

        h2 {
          font-size: 1.6em;
        }
      }
    </style>
  `;
}

/** Button styles for various button types */
export function getButtonStyles(): string {
  return `
    <style>
      /* Base button styles */
      .btn {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        border: none;
        padding: var(--space-2) var(--space-4);
        border-radius: 4px;
        font-size: 1em;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.2s ease;
        text-decoration: none;
        white-space: nowrap;
      }

      .btn:disabled {
        cursor: not-allowed;
        opacity: 0.6;
        transform: none;
      }

      .btn-primary {
        background: var(--accent);
        color: var(--text-on-color);
      }

      .btn-primary:hover:not(:disabled) {
        background: var(--accent-hover);
      }

      .btn-success {
        background: var(--good);
        color: var(--text-on-color);
      }

      .btn-success:hover:not(:disabled) {
        filter: brightness(0.9);
      }

      .btn-secondary {
        background: var(--text-muted);
        color: var(--text-on-color);
      }

      .btn-secondary:hover:not(:disabled) {
        background: var(--text);
      }

      .segmented { display: inline-flex; flex-wrap: wrap; }
      .segmented .segment { border-radius: 0; margin: 0; border: 1px solid var(--text-muted); }
      .segmented .segment:first-child { border-radius: 4px 0 0 4px; }
      .segmented .segment:last-child { border-radius: 0 4px 4px 0; }
      .segmented .segment:hover:not([aria-pressed="true"]) { border-color: var(--text); }
      .segmented .segment[aria-pressed="true"] { background: var(--accent-tint); border-color: var(--accent-hover); box-shadow: inset 0 0 0 1px var(--accent-hover); color: var(--text); font-weight: 700; }

      /* Destructive or irreversible actions only (UX.md) */
      .btn-danger {
        background: var(--danger);
        color: var(--text-on-color);
      }

      .btn-danger:hover:not(:disabled) {
        filter: brightness(0.9);
      }

      /* Compact button for inline form actions */
      .btn-sm {
        padding: 6px 12px;
        font-size: 0.85em;
      }

      /* Bare x that dismisses a banner or card */
      .btn-close {
        background: none;
        border: none;
        color: inherit;
        cursor: pointer;
        font-size: 18px;
        line-height: 1;
        padding: 0 4px;
      }

      /* Button with spinner */
      .btn .spinner {
        width: 20px;
        height: 20px;
      }

      .btn .spinner-inner {
        width: 100%;
        height: 100%;
        border: 2px solid transparent;
        border-top: 2px solid currentColor;
        border-radius: 50%;
        animation: spin 1s linear infinite;
      }

      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }

      /* HTMX loading states */
      .htmx-request .btn {
        opacity: 0.7;
        cursor: not-allowed;
      }

      .htmx-request .spinner {
        display: block !important;
      }

      .htmx-request .button-text {
        opacity: 0.7;
      }
    </style>
  `;
}

/** Form and input styles */
export function getFormStyles(): string {
  return `
    <style>
      /* Form containers */
      .form-container {
        background: var(--card-bg);
        border-radius: var(--card-radius);
        padding: var(--card-padding);
        box-shadow: var(--card-shadow);
        margin-bottom: 20px;
        border: 1px solid transparent;
      }

      .form-container h3 {
        margin-top: 0;
        margin-bottom: 20px;
        color: var(--text-color);
        font-size: 1.3em;
        font-weight: 600;
      }

      /* Form actions */
      .form-actions {
        display: flex;
        justify-content: center;
        gap: 15px;
      }

      /* Regular input fields */
      .form-input {
        width: 100%;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        font-size: 1em;
        transition: border-color 0.2s ease;
      }

      .form-input:focus {
        outline: none;
        border-color: var(--primary-color);
        box-shadow: var(--primary-focus-shadow);
      }

      /* Form labels */
      .form-label {
        display: block;
        margin-bottom: 5px;
        font-weight: 500;
        color: var(--text-color);
      }

      /* Form groups */
      .form-group {
        margin-bottom: 1rem;
      }

      .form-help {
        display: block;
        margin-top: 4px;
        font-size: 0.8em;
        color: var(--muted-color);
      }

      .form-choice {
        border: 0;
        padding: 0;
      }

      .form-choice legend {
        padding: 0;
      }

      .form-choice-option {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        min-height: var(--target-min);
        cursor: pointer;
      }

      .forecast-start-evidence {
        margin-top: var(--space-2);
        font-size: var(--text-sm);
      }

      .forecast-start-evidence p {
        margin: 0 0 4px;
      }

      .forecast-start-list {
        margin: 0;
        padding-left: 1.25rem;
        max-height: 8rem;
        overflow-y: auto;
      }
    </style>
  `;
}

/** Table styles for data display */
export function getTableStyles(): string {
  return `
    <style>
      /* Table container */
      .table-container {
        max-width: 100%;
        overflow-x: auto;
        padding: 1px;
        margin: 20px 0;
      }

      /* Base table styles */
      .data-table {
        border-collapse: collapse;
        width: 100%;
        box-shadow: var(--card-shadow);
        border-radius: var(--card-radius);
        overflow: hidden;
        font-size: 14px;
        background: var(--card-bg);
      }

      .data-table th,
      .data-table td {
        border: 1px solid var(--border-color);
        padding: 8px 12px;
        text-align: right;
        min-width: 90px;
      }

      .data-table th {
        background-color: var(--bg-color);
        font-weight: 600;
        color: var(--text-color);
        position: sticky;
        top: 0;
        z-index: 10;
        box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        white-space: nowrap;
      }

      .data-table tr:nth-child(even) {
        background-color: var(--bg-color);
      }

      .data-table tr:hover {
        background-color: var(--surface-sunken);
        transition: background-color 0.2s ease;
      }

      /* Sortable headers */
      .sortable-header {
        cursor: pointer;
        user-select: none;
        position: relative;
        transition: background-color 0.2s ease;
      }

      .sortable-header:hover {
        background-color: var(--surface-sunken) !important;
      }

      .sortable-header::after {
        content: '';
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        width: 0;
        height: 0;
        border-left: 4px solid transparent;
        border-right: 4px solid transparent;
        opacity: 0.3;
      }

      .sortable-header.sort-asc::after {
        border-bottom: 6px solid var(--muted-color);
        opacity: 1;
      }

      .sortable-header.sort-desc::after {
        border-top: 6px solid var(--muted-color);
        opacity: 1;
      }

      .sortable-header:not(.sort-asc):not(.sort-desc)::after {
        border-bottom: 6px solid var(--border-strong);
      }

      /* Table cell types */
      .table-cell-left {
        text-align: left !important;
        font-weight: 500;
      }

      .table-cell-sticky-left {
        position: sticky;
        left: 0;
        background: inherit;
        border-right: 2px solid var(--border-color);
        min-width: 200px !important;
        width: 200px !important;
        z-index: 5;
        max-width: 250px;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left !important;
      }

      .table-cell-total {
        border-left: 2px solid var(--border-color);
        font-weight: 600;
        background: var(--bg-color);
      }

      .table-row-total {
        font-weight: 600;
        border-top: 2px solid var(--text-color);
        background: var(--bg-color) !important;
        position: sticky;
        bottom: 0;
        z-index: 10;
        box-shadow: 0 -1px 2px rgba(0,0,0,0.1);
      }

      /* Amount styling */
      .amount {
        font-variant-numeric: tabular-nums;
      }

      .amount.negative {
        color: var(--expense-color);
        font-weight: 500;
      }

      .amount.positive {
        color: var(--income-color);
        font-weight: 500;
      }

      .amount.grand-total {
        font-size: 1.1em;
        border: 2px solid var(--text-color) !important;
      }
    </style>
  `;
}

/** Alert and message styles */
export function getAlertStyles(): string {
  return `
    <style>
      /* Base alert styles */
      .alert {
        padding: 15px;
        border-radius: 8px;
        font-weight: 500;
        margin: 20px 0;
      }

      .alert:empty {
        display: none;
      }

      .alert-success {
        background-color: var(--good-tint);
        color: var(--good);
        border: 1px solid var(--good-border);
      }

      .alert-error {
        background-color: var(--danger-tint);
        color: var(--danger);
        border: 1px solid var(--danger-border);
      }

      .alert-warning {
        background-color: var(--attention-tint);
        color: var(--attention);
        border: 1px solid var(--attention-border);
      }

      .alert-info {
        background-color: var(--info-tint);
        color: var(--info);
        border: 1px solid var(--info-border);
      }

      .undo-notice {
        display: flex;
        align-items: center;
        gap: var(--space-3);
      }

      /* Loading placeholder */
      .loading-placeholder {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 40px 20px;
        color: var(--muted-color);
      }

      .loading-placeholder .spinner {
        width: 40px;
        height: 40px;
        margin-bottom: 15px;
      }

      .loading-placeholder .spinner-inner {
        width: 100%;
        height: 100%;
        border: 3px solid var(--surface-muted);
        border-top: 3px solid var(--primary-color);
        border-radius: 50%;
        animation: spin 1s linear infinite;
      }
    </style>
  `;
}

/** Utility styles for common patterns */
export function getUtilityStyles(): string {
  return `
    <style>
      /* Text utilities */
      .text-center { text-align: center; }
      .text-left { text-align: left; }
      .text-right { text-align: right; }

      .text-muted { color: var(--muted-color); }
      .text-primary { color: var(--primary-color); }
      .text-success { color: var(--success-color); }
      .text-danger { color: var(--danger-color); }
      .text-warning { color: var(--warning-accent); }

      /* Planned values must never read as actuals (UX.md) */
      .is-forecast { opacity: 0.75; font-style: italic; }

      /* Visually hidden, still read aloud (#2615) */
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

      /* Display utilities */
      .d-none { display: none; }
      .d-block { display: block; }
      .d-inline { display: inline; }
      .d-inline-block { display: inline-block; }
      .d-flex { display: flex; }

      /* Flex utilities */
      .flex-column { flex-direction: column; }
      .flex-row { flex-direction: row; }
      .justify-content-center { justify-content: center; }
      .justify-content-between { justify-content: space-between; }
      .align-items-center { align-items: center; }
      .flex-gap { gap: 15px; }

      /* Spacing utilities */
      .m-0 { margin: 0; }
      .mt-1 { margin-top: 0.5rem; }
      .mt-2 { margin-top: 1rem; }
      .mt-3 { margin-top: 1.5rem; }
      .mb-1 { margin-bottom: 0.5rem; }
      .mb-2 { margin-bottom: 1rem; }
      .mb-3 { margin-bottom: 1.5rem; }

      .p-0 { padding: 0; }
      .pt-1 { padding-top: 0.5rem; }
      .pt-2 { padding-top: 1rem; }
      .pb-1 { padding-bottom: 0.5rem; }
      .pb-2 { padding-bottom: 1rem; }

      /* Border utilities */
      .border { border: 1px solid var(--border-color); }
      .border-top { border-top: 1px solid var(--border-color); }
      .border-bottom { border-bottom: 1px solid var(--border-color); }
      .rounded { border-radius: 4px; }
      .rounded-lg { border-radius: 8px; }

      /* Shadow utilities */
      .shadow-sm { box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
      .shadow { box-shadow: var(--box-shadow); }
      .shadow-lg { box-shadow: 0 4px 16px rgba(0,0,0,0.15); }

      /* Background utilities */
      .bg-white { background-color: var(--card-bg); }
      .bg-light { background-color: var(--bg-color); }
      .bg-primary { background-color: var(--primary-color); }
      .bg-success { background-color: var(--success-color); }
      .bg-danger { background-color: var(--danger-color); }
    </style>
  `;
}

/** Tooltip and interactive element styles */
export function getTooltipStyles(): string {
  return `
    <style>
      /* Tooltip styles */
      .tooltip {
        position: relative;
        cursor: help;
      }

      .tooltip:hover::after {
        content: attr(data-tooltip);
        position: absolute;
        bottom: 125%;
        left: 50%;
        transform: translateX(-50%);
        background: var(--text-color);
        color: white;
        padding: 8px 12px;
        border-radius: 4px;
        font-size: 0.8em;
        white-space: nowrap;
        z-index: 1000;
        box-shadow: 0 2px 8px rgba(0,0,0,0.2);
      }

      .tooltip:hover::before {
        content: '';
        position: absolute;
        bottom: 120%;
        left: 50%;
        transform: translateX(-50%);
        border: 5px solid transparent;
        border-top-color: var(--text-color);
        z-index: 1000;
      }

      /* Issue indicators */
      .issue-indicator {
        display: inline-block;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        margin-left: 5px;
      }

      .issue-error {
        background: var(--danger-color);
      }

      .issue-warning {
        background: var(--warning-accent);
      }

      .issue-success {
        background: var(--success-color);
      }
    </style>
  `;
}

/** Grid and layout utilities */
export function getGridStyles(): string {
  return `
    <style>
      /* Grid layouts */
      .grid {
        display: grid;
        gap: 15px;
      }

      .grid-cols-1 { grid-template-columns: 1fr; }
      .grid-cols-2 { grid-template-columns: repeat(2, 1fr); }
      .grid-cols-3 { grid-template-columns: repeat(3, 1fr); }
      .grid-cols-4 { grid-template-columns: repeat(4, 1fr); }

      .grid-auto-fit {
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      }

      .grid-auto-fill {
        grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      }

      /* Grid gaps */
      .gap-sm { gap: 10px; }
      .gap-md { gap: 15px; }
      .gap-lg { gap: 25px; }

      /* Responsive grid adjustments */
      @media (max-width: 768px) {
        .grid-cols-2,
        .grid-cols-3,
        .grid-cols-4 {
          grid-template-columns: 1fr;
        }

        .grid-auto-fit,
        .grid-auto-fill {
          grid-template-columns: 1fr;
        }
      }
    </style>
  `;
}

/** Code and preformatted text styles */
export function getCodeStyles(): string {
  return `
    <style>
      /* Code blocks */
      .code-block {
        background: var(--bg-color);
        padding: 15px;
        border-radius: 4px;
        border-left: 3px solid var(--primary-color);
        font-family: var(--font-mono);
        font-size: 0.9em;
        line-height: 1.4;
        overflow-x: auto;
        margin: 15px 0;
      }

      /* Inline code */
      .code-inline {
        background: var(--bg-color);
        padding: 2px 6px;
        border-radius: 3px;
        font-family: var(--font-mono);
        font-size: 0.9em;
        color: var(--code-color);
      }

      /* CSV example styling */
      .csv-example {
        background: var(--bg-color);
        padding: 15px;
        border-radius: 4px;
        border-left: 3px solid var(--primary-color);
        font-family: 'SF Mono', 'Monaco', 'Cascadia Code', monospace;
        font-size: 0.9em;
        line-height: 1.4;
        overflow-x: auto;
      }
    </style>
  `;
}

/** Import/Export specific component styles */
export function getImportExportStyles(): string {
  return `
    <style>
      /* Preview container */
      .preview-container {
        background: var(--card-bg);
        border-radius: var(--card-radius);
        overflow: hidden;
        box-shadow: var(--card-shadow);
        margin-bottom: 20px;
        border: 1px solid transparent;
      }

      .preview-header {
        background: var(--bg-color);
        color: var(--text-color);
        padding: 20px;
        border-bottom: 1px solid var(--border-color);
      }

      .preview-header h3 {
        margin: 0 0 15px 0;
        font-size: 1.3em;
        font-weight: 600;
      }

      /* Preview statistics */
      .preview-stats {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 15px;
        margin-top: 15px;
      }

      .stat-item {
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 10px;
        background: var(--surface-sunken);
        border-radius: 4px;
        border: 1px solid var(--border-color);
      }

      .stat-value {
        font-size: 1.4em;
        font-weight: 600;
        margin-bottom: 5px;
        color: var(--text-color);
      }

      .stat-label {
        font-size: 0.9em;
        color: var(--muted-color);
      }

      /* Preview table specific styles */
      .preview-table-container {
        max-height: 400px;
        overflow-y: auto;
      }

      .preview-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.9em;
      }

      .preview-table th,
      .preview-table td {
        padding: 8px 12px;
        text-align: left;
        border-bottom: 1px solid var(--border-color);
      }

      .preview-table th {
        background: var(--bg-color);
        font-weight: 600;
        color: var(--text-color);
        position: sticky;
        top: 0;
        z-index: 10;
        border-bottom: 2px solid var(--border-color);
      }

      .preview-table tr:hover {
        background: var(--bg-color);
      }

      .row-with-error {
        background: var(--warning-border) !important;
      }

      .row-with-warning {
        background: var(--warning-bg) !important;
      }

      /* Confirm import section */
      .confirm-import-container {
        display: flex;
        justify-content: center;
        gap: 15px;
        padding: 20px;
        background: var(--bg-color);
        border-top: 1px solid var(--border-color);
      }

      .import-actions {
        display: flex;
        gap: 15px;
      }

      /* Instructions styling */
      .instruction-content {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 25px;
      }

      .format-example h4,
      .format-notes h4 {
        color: var(--text-color);
        margin-bottom: 15px;
        font-size: 1.1em;
        font-weight: 600;
      }

      .format-notes ul {
        margin: 0;
        padding-left: 20px;
      }

      .format-notes li {
        margin-bottom: 8px;
        line-height: 1.5;
      }

      .format-notes strong {
        color: var(--text-color);
      }

      /* History placeholder */
      .history-placeholder {
        text-align: center;
        color: var(--muted-color);
        font-style: italic;
        padding: 30px 20px;
        background: var(--bg-color);
        border-radius: 4px;
        border: 1px solid var(--border-color);
      }

      /* Responsive adjustments for import/export */
      @media (max-width: 768px) {
        .instruction-content {
          grid-template-columns: 1fr;
          gap: 20px;
        }

        .import-actions {
          flex-direction: column;
          align-items: center;
        }

        .preview-stats {
          grid-template-columns: repeat(2, 1fr);
        }
      }
    </style>
  `;
}

/** Modal dialog styles */
export function getModalStyles(): string {
  return `
    <style>
      /* Modal overlay */
      .modal {
        display: none;
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: rgba(0,0,0,0.5);
        z-index: 1000;
        align-items: center;
        justify-content: center;
      }

      .modal.active {
        display: flex;
      }

      /* Modal content */
      .modal-content {
        background: var(--card-bg);
        border-radius: 8px;
        padding: 30px;
        max-width: 500px;
        width: 90%;
        max-height: 90vh;
        overflow-y: auto;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
      }

      /* Modal size variants */
      .modal-small .modal-content {
        max-width: 400px;
      }

      .modal-large .modal-content {
        max-width: 700px;
      }

      /* Modal header */
      .modal-header {
        margin-bottom: 20px;
      }

      .modal-header-with-close {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
      }

      .modal-header h2 {
        margin: 0;
        color: var(--text-color);
      }

      .modal-close {
        background: none;
        border: none;
        font-size: 32px;
        font-weight: 300;
        line-height: 1;
        color: var(--muted-color);
        cursor: pointer;
        padding: 0;
        width: 32px;
        height: 32px;
        border-radius: 4px;
      }

      .modal-close:hover {
        background-color: var(--bg-color);
        color: var(--text-color);
      }

      /* Form actions in modals */
      .form-actions {
        display: flex;
        justify-content: flex-end;
        gap: 10px;
        margin-top: 25px;
      }
    </style>
  `;
}

/** Badge component styles */
export function getBadgeStyles(): string {
  return `
    <style>
      /* Base badge */
      .badge {
        display: inline-block;
        padding: 4px 10px;
        font-size: 0.75rem;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        border-radius: 4px;
        white-space: nowrap;
      }

      .badge-active {
        background: var(--good-tint);
        color: var(--good);
        border: 1px solid var(--good-border);
      }

      .badge-inactive {
        background: var(--danger-tint);
        color: var(--danger);
        border: 1px solid var(--danger-border);
      }

      .badge-source,
      .badge-rule,
      .badge-transfer,
      .badge-suggested,
      .badge-assumed {
        background: var(--page-bg);
        color: var(--text-muted);
        border: 1px solid var(--border);
      }

      .badge-bucket {
        background: var(--surface);
        color: var(--text);
        border: 1px solid var(--border);
      }

      .badge-warning {
        background: var(--attention-tint);
        color: var(--attention);
        border: 1px solid var(--attention-border);
      }

      /* Frequency badges */
      .frequency-badge {
        padding: 4px 10px;
        font-size: 0.75rem;
        font-weight: 600;
        border-radius: 4px;
        text-transform: uppercase;
      }

      .frequency-badge.monthly {
        background: var(--accent-bg);
        color: var(--accent-strong);
      }

      .frequency-badge.quarterly {
        background: var(--purple-bg);
        color: var(--purple-strong);
      }

      .frequency-badge.yearly {
        background: var(--orange-bg);
        color: var(--orange-deep);
      }

      .frequency-badge.once {
        background: var(--success-bg-subtle);
        color: var(--good-color);
      }

      /* Account type badges */
      .account-type-badge {
        padding: 4px 10px;
        font-size: 0.75rem;
        font-weight: 600;
        border-radius: 4px;
        text-transform: uppercase;
      }

      .account-type-badge.cash {
        background: var(--success-bg);
        color: var(--success-text);
      }

      .account-type-badge.credit {
        background: var(--warning-bg);
        color: var(--warning-color);
      }

      .account-type-badge.investment {
        background: var(--primary-bg);
        color: var(--primary-active);
      }

      /* Scenario badge */
      .scenario-badge {
        display: inline-block;
        padding: 4px 10px;
        font-size: 0.75rem;
        font-weight: 600;
        border-radius: 4px;
        background: var(--accent-bg);
        color: var(--primary-hover);
      }
    </style>
  `;
}

/** Scroll-to-top button styles */
export function getPurposeLineStyles(): string {
  return `
    <style>
      .purpose-line { margin: 0 0 var(--space-3); color: var(--text-muted); max-width: 60ch; }
    </style>
  `;
}

export function getScrollToTopStyles(): string {
  return `
    <style>
      /* Scroll to Top Button */
      .scroll-to-top-btn {
        position: fixed;
        bottom: 30px;
        left: 50%;
        transform: translateX(-50%);
        background: var(--primary-color);
        color: white;
        border: none;
        border-radius: 50px;
        padding: 12px 20px;
        font-size: 0.9rem;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(0, 123, 255, 0.4);
        transition: all 0.3s ease;
        z-index: 9999;
        display: flex;
        align-items: center;
        gap: 6px;
        touch-action: manipulation;
      }

      .scroll-to-top-btn:hover {
        background: var(--primary-hover);
        transform: translateX(-50%) translateY(-2px);
        box-shadow: 0 6px 16px rgba(0, 123, 255, 0.5);
      }

      .scroll-to-top-btn:active {
        transform: translateX(-50%) translateY(0);
      }

      .scroll-to-top-btn.hidden {
        opacity: 0;
        pointer-events: none;
        transform: translateX(-50%) translateY(10px);
      }

      /* One rule for every dialog: the button steps aside while one is open (#2434). */
      body:has(.modal.active) .scroll-to-top-btn {
        opacity: 0;
        pointer-events: none;
      }

      @media (max-width: 768px) {
        .scroll-to-top-btn {
          bottom: 20px;
          padding: 10px 16px;
          font-size: 0.85rem;
        }
      }

      /* Above the fixed bottom nav (76px matches the page's bottom padding). */
      @media (max-width: 767.98px) {
        .scroll-to-top-btn {
          bottom: calc(76px + env(safe-area-inset-bottom, 0px));
        }
      }
    </style>
  `;
}

/** Type-to-filter box above a searchable select (built by public/select-search-controller.js) */
export function getSelectSearchStyles(): string {
  return `
    <style>
      .select-search {
        display: block;
        width: 100%;
        margin-bottom: var(--space-1);
      }

      /* An unused category in any picker or list, muted but still there (owner, #2477) */
      .category-unused {
        color: var(--text-unused);
      }
    </style>
  `;
}

/** Find bar styles (desktop app; the bar itself is built by public/find-bar-controller.js, so the markup has one source) */
export function getFindBarStyles(): string {
  return `
    <style>
      .find-bar {
        position: fixed;
        top: 12px;
        right: 12px;
        z-index: 9999;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 8px;
        background: var(--card-bg);
        color: var(--text-color);
        border: 1px solid var(--border-color);
        border-radius: var(--card-radius);
        box-shadow: var(--box-shadow);
        font-size: 0.9rem;
      }

      .find-bar input[type="search"] {
        width: 180px;
        padding: 4px 6px;
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        background: var(--surface);
        color: var(--text);
        font-size: 0.9rem;
      }

      .find-bar button {
        border: 1px solid var(--border-strong);
        background: var(--page-bg);
        color: var(--text);
        border-radius: 4px;
        padding: 2px 8px;
        cursor: pointer;
        font-size: 0.9rem;
      }

      .find-bar button:hover {
        border-color: var(--primary-color);
        color: var(--primary-color);
      }

      .find-bar button:focus-visible,
      .find-bar input[type="search"]:focus-visible {
        outline: 2px solid var(--primary-color);
        outline-offset: 1px;
      }

      .find-bar .find-count {
        min-width: 64px;
        text-align: center;
        color: var(--muted-color);
      }

      .find-bar.no-match .find-count {
        color: var(--danger-color);
      }
    </style>
  `;
}

/** The bank-balance check line shared by Accounts and Live Connections (#748) */
export function getBalanceCheckStyles(): string {
  return `
    <style>
      .balance-check {
        font-size: 0.8rem;
        color: var(--muted-color);
        margin-top: 0.25rem;
      }
      .balance-check-warning {
        color: var(--warning-color);
        font-weight: 600;
      }
    </style>
  `;
}

/** Combines all the shared styles into a single function */
export function getAllSharedStyles(): string {
  return [
    getBaseStyles(),
    getButtonStyles(),
    getFormStyles(),
    getTableStyles(),
    getAlertStyles(),
    getUtilityStyles(),
    getTooltipStyles(),
    getGridStyles(),
    getCodeStyles(),
    getImportExportStyles(),
    getModalStyles(),
    getBadgeStyles(),
    getBalanceCheckStyles(),
    getPurposeLineStyles(),
    getScrollToTopStyles(),
    getFindBarStyles(),
    getSelectSearchStyles(),
  ].join("\n");
}
