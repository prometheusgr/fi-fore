/** ReconciliationStyles - CSS styles for the Reconciliation view */

import { getNoPlanCategoryStyles } from "../sections/NoPlanCategoryGroups";
import { getAskAboutFormStyles } from "../shared/AskAboutForm";
import { getCrossMonthNoteStyles } from "../components/CrossMonthNote";
import { getTransactionRowStyles } from "../../components/TransactionRow";
import { getMatchCompareStyles } from "../../components/MatchCompare";
import { getRowMenuStyles } from "../../components/RowMenu";

/** Get container and layout styles */
export function getContainerStyles(): string {
  return `
    .reconciliation-container {
      padding: 20px;
      max-width: 1400px;
      margin: 0 auto;
    }

    .month-selector {
      display: flex;
      flex-direction: column;
      gap: 15px;
      margin-bottom: 20px;
      padding: 15px;
      background: var(--surface);
      border-radius: 8px;
      position: sticky;
      top: 0;
      z-index: 100;
      box-shadow: var(--card-shadow);
    }

    .month-selector > h2 {
      margin: 0;
      font-size: 24px;
    }

    .month-nav {
      display: flex;
      gap: 10px;
    }

    .jump-to-nav {
      display: flex;
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      flex-wrap: wrap;
    }

    .jump-to-link {
      display: inline-block;
      padding: 6px 14px;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 20px;
      color: var(--text);
      text-decoration: none;
      font-size: 13px;
      font-weight: 500;
      transition: all 0.2s ease;
      cursor: pointer;
    }

    .jump-to-link:hover {
      background: var(--surface-sunken);
      border-color: var(--text-muted);
      color: var(--text);
    }

    .jump-to-link.active {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--text-on-color);
      font-weight: 600;
    }

    .filter-section {
      background: var(--surface);
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 30px;
      box-shadow: var(--card-shadow);
    }
  `;
}

/** Get summary card and variance indicator styles */
export function getSummaryStyles(): string {
  return `
    ${getCrossMonthNoteStyles()}
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
      gap: 20px;
      margin-bottom: 30px;
    }

    .summary-card {
      background: var(--surface);
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 20px;
      box-shadow: var(--card-shadow);
    }

    .summary-card h3 {
      margin: 0 0 15px 0;
      font-size: 14px;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--text-muted);
    }

    .summary-value {
      font-size: 28px;
      font-weight: 700;
      margin: 10px 0;
    }

    .summary-value.positive { color: var(--text); }
    .summary-value.negative { color: var(--text); }

    .summary-subtitle {
      font-size: 14px;
      color: var(--text-muted);
      margin-top: 5px;
    }

    .variance-indicator {
      padding: 6px 12px;
      border-radius: 4px;
      font-weight: 600;
      display: inline-block;
      margin-top: 8px;
    }

    .variance-positive {
      background: var(--good-tint);
      color: var(--good);
    }

    .variance-negative {
      background: var(--danger-tint);
      color: var(--danger);
    }

    .variance-neutral {
      background: var(--border);
      color: var(--text);
    }

    .match-rate {
      font-size: 20px;
      font-weight: 700;
      color: var(--accent);
    }

  `;
}

/** Get section header and border styles */
export function getSectionStyles(): string {
  return `
    .section {
      background: var(--surface);
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 30px;
      box-shadow: var(--card-shadow);
    }

    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
      padding-bottom: 15px;
      border-bottom: 2px solid var(--surface-sunken);
    }

    .section-title {
      font-size: 18px;
      font-weight: 700;
      margin: 0;
    }

    .section-subtitle {
      color: var(--text-muted);
      font-size: 14px;
      margin-top: 5px;
    }

    .needs-review-section {
      background: var(--surface);
      border: 2px solid var(--border-strong);
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 30px;
    }

    .needs-review-section .section-title {
      color: var(--text);
    }

    .needs-review-flag {
      color: var(--attention);
    }

    .needs-review-section.is-done {
      background: transparent;
      border: 0;
      padding: 0;
    }

    .needs-review-section.is-done .section-title {
      color: inherit;
    }

    .all-reconciled-message {
      text-align: center;
      padding: 30px;
      font-size: 16px;
      margin: 0;
    }

    .all-reconciled-message .page-empty-state p {
      color: inherit;
    }

    .needs-review-subsection {
      margin-top: 25px;
      padding: 15px;
      background: white;
      border-radius: 6px;
      border: 1px solid var(--border);
    }

    .needs-review-subtitle {
      margin: 0 0 15px 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--text);
    }

    .subtitle-hint {
      font-size: 14px;
      font-weight: 400;
      color: var(--text-muted);
      font-style: italic;
    }

    .subtitle-hint-demoted {
      margin: -8px 0 12px 0;
      font-size: 12px;
      font-style: normal;
      color: var(--text-muted);
    }

    .needs-review-actions-bar {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Pinned under the jump-to bar while a selection exists, and under the rule offer when one shows; the controllers set the offsets. */
    .needs-review-bulk-bar {
      position: sticky;
      top: calc(var(--bulk-bar-top, 0px) + 8px + var(--rule-offer-height, 0px));
      z-index: 90;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 8px 12px;
      margin-bottom: 12px;
      background: var(--surface);
      /* The warning colour of the section it belongs to. */
      border: 1px solid var(--attention);
      border-radius: var(--card-radius);
      box-shadow: var(--box-shadow);
    }

    .needs-review-bulk-bar[hidden] {
      display: none;
    }

    .needs-review-bulk-bar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    @media (max-width: 768px) {
      .needs-review-bulk-bar {
        padding: 8px;
      }

      .needs-review-bulk-bar .btn {
        padding: 8px 12px;
        font-size: 13px;
      }
    }

    .bulk-selection-count-inline {
      font-size: 12px;
      font-weight: 600;
      color: var(--text);
      padding: 4px 8px;
      background: var(--page-bg);
      border-radius: 999px;
      min-width: 84px;
      text-align: center;
    }

    .review-group {
      margin-top: var(--space-3);
      border: 1px solid var(--border);
      border-radius: 10px;
    }

    .review-group-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-3);
      color: var(--review-group-fg);
      background: var(--review-group-bg);
      border-bottom: 1px solid var(--review-group-border);
      border-radius: 9px 9px 0 0;
    }

    .review-group-header > .txn-row-svg { width: 18px; height: 18px; }
    .review-group-title { margin: 0; font-size: 1rem; font-weight: 700; color: inherit; }
    .review-group-count { font-size: var(--text-sm); }
    .review-group-actions { display: flex; gap: var(--space-2); margin-left: auto; }
    .review-group-actions:empty { display: none; }

    .review-group.is-good { --review-group-fg: var(--good); --review-group-bg: var(--good-tint); --review-group-border: var(--good-border); }
    .review-group.is-info { --review-group-fg: var(--info); --review-group-bg: var(--info-tint); --review-group-border: var(--info-border); }
    .review-group.is-danger { --review-group-fg: var(--danger); --review-group-bg: var(--danger-tint); --review-group-border: var(--danger-border); }
    .review-group.is-attention { --review-group-fg: var(--attention); --review-group-bg: var(--attention-tint); --review-group-border: var(--attention-border); }
    .review-group.is-neutral { --review-group-fg: var(--text); --review-group-bg: var(--page-bg); --review-group-border: var(--border); }

    .review-group .txn-row:last-child { border-bottom: none; }

    .txn-row-why { color: var(--text-muted); font-size: var(--text-sm); }

    ${getNoPlanCategoryStyles()}
    ${getAskAboutFormStyles()}

    ${getRowMenuStyles()}

    .empty-state {
      text-align: center;
      padding: 40px;
      color: var(--text-muted);
    }

    .empty-state-icon {
      font-size: 48px;
      margin-bottom: 15px;
    }

    .positive { color: var(--text); }
    .negative { color: var(--text); }
  `;
}

/** Get table styles for match tables and needs-review tables */
export function getTableStyles(): string {
  return `
    .match-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 15px;
    }

    .match-table th,
    .match-table td {
      padding: 12px;
      text-align: left;
      border-bottom: 1px solid var(--surface-sunken);
    }

    .match-table th {
      background: var(--page-bg);
      font-weight: 600;
      position: sticky;
      top: 0;
    }

    .match-table tr:hover {
      background: var(--page-bg);
    }

    .needs-review-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 10px;
    }

    .needs-review-table th,
    .needs-review-table td {
      padding: 10px;
      text-align: left;
      border-bottom: 1px solid var(--surface-sunken);
    }

    .needs-review-table th {
      background: var(--page-bg);
      font-weight: 600;
      font-size: 13px;
      text-transform: uppercase;
      color: var(--text);
    }

    .needs-review-table tr:hover {
      background: var(--page-bg);
    }

    .past-charges summary {
      color: var(--accent);
      cursor: pointer;
      font-size: var(--text-sm);
    }

    .past-charges-table {
      margin-top: var(--space-1);
      border-collapse: collapse;
      color: var(--text-muted);
      font-size: var(--text-sm);
    }

    .past-charges-table td {
      padding: var(--space-1) var(--space-3) var(--space-1) 0;
      border: none;
      vertical-align: top;
    }

    .past-charges-table .past-charge-date,
    .past-charges-table .past-charge-amount {
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    .past-charges-table .past-charge-amount {
      text-align: right;
      padding-right: 0;
    }

    .past-charges-table .past-charge-desc {
      overflow-wrap: anywhere;
    }
  `;
}

/** Get category-specific styles including hierarchy and transactions */
export function getCategoryStyles(): string {
  return `
    .category-link {
      color: var(--accent);
      text-decoration: none;
      font-weight: 600;
    }

    .category-link:hover {
      text-decoration: underline;
      color: var(--accent-hover);
    }

    /* Expand/collapse controls */
    .expand-icon {
      display: inline-block;
      cursor: pointer;
      font-size: 12px;
      color: var(--accent);
      margin-right: 5px;
      transition: transform 0.2s;
      user-select: none;
    }

    .collapsible.collapsed .expand-icon {
      transform: rotate(0deg);
    }

    .collapsible:not(.collapsed) .expand-icon {
      transform: rotate(90deg);
    }

    .btn-expand-collapse {
      padding: 4px 12px;
      font-size: 0.85rem;
      border: 1px solid var(--accent);
      background: white;
      color: var(--accent);
      border-radius: 4px;
      cursor: pointer;
      transition: all 0.2s ease;
    }

    .btn-expand-collapse:hover {
      background: var(--accent);
      color: white;
    }

    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    /* Transaction table styles */
    .recon-transactions-table {
      width: 100%;
      border-collapse: collapse;
      margin: 0;
      font-size: 13px;
    }

    .recon-transactions-table th {
      background: var(--surface-sunken);
      padding: 8px 12px;
      text-align: left;
      font-weight: 600;
      color: var(--text);
      font-size: 12px;
      border-bottom: 2px solid var(--border);
    }

    .recon-transactions-table td {
      padding: 6px 12px;
      border-bottom: 1px solid var(--surface-sunken);
    }

    /* Category inline editing styles */
    .category-display,
    .budget-category-display {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .category-select-inline,
    .budget-category-select-inline {
      padding: 4px 8px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 11px;
      min-width: 140px;
      background: white;
      cursor: pointer;
      transition: border-color 0.2s, background-color 0.2s;
    }

    .category-select-inline:hover,
    .budget-category-select-inline:hover {
      border-color: var(--accent);
    }

    .category-select-inline:focus,
    .budget-category-select-inline:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 2px rgba(0, 123, 255, 0.1);
    }

    .category-select-inline.modified,
    .budget-category-select-inline.modified {
      background-color: var(--attention-tint);
      border-color: var(--attention);
    }

    .category-original {
      font-size: 10px;
      color: var(--text-muted);
      font-style: italic;
    }

    .budget-category-override-indicator {
      font-size: 10px;
      opacity: 0.7;
    }

    /* Category notes styles */
    .category-notes {
      position: relative;
    }

    .category-notes-display {
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 4px;
      min-height: 24px;
      transition: background-color 0.2s;
      font-size: 12px;
      color: var(--text);
      white-space: pre-wrap;
      word-break: break-word;
    }

    .category-notes-display:hover {
      background-color: var(--page-bg);
    }

    .category-notes-display.has-notes {
      background-color: var(--attention-tint);
      border: 1px solid var(--attention);
    }

    .category-notes-display.empty {
      color: var(--text-disabled);
      font-style: italic;
    }

    .category-notes-edit {
      display: none;
      flex-direction: column;
      gap: 4px;
    }

    .category-notes-edit.active {
      display: flex;
    }

    .category-notes-textarea {
      width: 100%;
      min-height: 60px;
      padding: 6px 8px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 12px;
      font-family: inherit;
      resize: vertical;
    }

    .category-notes-textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 2px rgba(0, 123, 255, 0.1);
    }

    .category-notes-buttons {
      display: flex;
      gap: 4px;
      justify-content: flex-end;
    }

    /* Budget category styles */
    .budget-category-current {
      background-color: var(--accent-tint);
      padding: 3px 8px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--accent);
      display: inline-block;
    }

    .budget-category-current.budget-category-override {
      background-color: var(--attention-tint);
      color: var(--attention);
      border: 1px solid var(--attention);
    }

    .budget-category-override-indicator {
      font-size: 10px;
      opacity: 0.7;
    }

    /* Forecast Context Info in Notes */
    .forecast-context-info {
      background: var(--page-bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 8px 10px;
      margin-bottom: 8px;
      font-size: 11px;
    }

    .forecast-context-row {
      margin: 4px 0;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .forecast-context-link {
      color: var(--accent);
      text-decoration: none;
      font-weight: 500;
      font-size: 11px;
    }

    .forecast-context-link:hover {
      text-decoration: underline;
    }
  `;
}

/** Get matching control styles */
export function getMatchingStyles(): string {
  return `
    .suggestion-card {
      background: var(--attention-tint);
      border: 1px solid var(--attention);
      border-radius: 6px;
      padding: 15px;
      margin: 10px 0;
    }

    .suggestion-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }

    .suggestion-details {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 15px;
      margin: 10px 0;
      font-size: 14px;
    }

    /* Manual Matching UI */
    .manual-match-container {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .manual-match-display {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .manual-match-edit {
      display: none;
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
    }

    .match-controls-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .match-filter-input {
      padding: 6px 10px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 12px;
      min-width: 300px;
      max-width: 400px;
      margin-bottom: 5px;
      background: white;
    }

    .match-filter-input:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 0.2rem rgba(0, 123, 255, 0.25);
    }

    .transaction-select,
    .forecast-select {
      padding: 6px 10px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 12px;
      min-width: 300px;
      max-width: 400px;
      background: white;
    }

    /* Cancelling a forecast is destructive; no shared danger button exists yet. */
    .btn.btn-confirm-cancel {
      background: var(--danger);
      color: white;
    }

    .btn.btn-confirm-cancel:hover:not(:disabled) {
      filter: brightness(0.9);
    }

    /* Dense table cell: keep the shared buttons compact until a size scale exists (#285). */
    .category-notes-buttons .btn {
      padding: 4px 12px;
      font-size: 12px;
    }

    .needs-review-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: flex-start;
      min-width: 160px;
    }

    .needs-review-actions .manual-match-container {
      width: 100%;
    }

    .needs-review-actions .manual-match-display {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .needs-review-actions .manual-match-edit {
      display: flex;
      flex-direction: column;
      gap: 8px;
      width: 100%;
      padding: 10px;
      background: var(--page-bg);
      border-radius: 4px;
      border: 1px solid var(--border);
    }

    .needs-review-actions .match-filter-input {
      width: 100%;
      min-width: 250px;
      padding: 8px;
      font-size: 13px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      box-sizing: border-box;
    }

    .needs-review-actions .match-filter-input:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 0.2rem rgba(0, 123, 255, 0.25);
    }

    .needs-review-actions .transaction-select,
    .needs-review-actions .forecast-select {
      width: 100%;
      min-width: 250px;
      padding: 8px;
      font-size: 13px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      box-sizing: border-box;
    }

    .needs-review-actions .match-controls-row {
      display: flex;
      gap: 8px;
      align-items: center;
      justify-content: flex-start;
    }

    .forecast-category-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: 0;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
    }

    .forecast-category-button:hover {
      border-color: var(--accent);
    }

    .forecast-category-button:focus-visible {
      outline: none;
      box-shadow: var(--primary-focus-shadow);
    }

    .transaction-category-select {
      max-width: 170px;
      padding: 6px 8px;
      font-size: 13px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      background: var(--surface);
      color: var(--text);
    }

    .transaction-category-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .delay-edit {
      width: 100%;
    }

    .delay-form {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
      background: var(--attention-tint);
      border-radius: 6px;
      border: 1px solid var(--attention);
    }

    .delay-form label {
      font-size: 12px;
      font-weight: 600;
      color: var(--attention);
      margin-bottom: -4px;
    }

    .delay-month-input {
      padding: 8px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 14px;
    }

    .delay-reason-input {
      padding: 8px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 14px;
    }

    .delay-actions {
      display: flex;
      gap: 8px;
      margin-top: 4px;
    }

    .cancel-edit {
      margin-top: 10px;
    }

    .cancel-form {
      background: var(--attention-tint);
      border: 1px solid var(--attention);
      border-radius: 4px;
      padding: 12px;
      font-size: 13px;
      margin-top: 8px;
    }

    .cancel-form label {
      display: block;
      margin-bottom: 4px;
      font-weight: 500;
      color: var(--text);
    }

    .cancel-scope-options {
      margin: 10px 0;
    }

    .cancel-scope-options label {
      display: block;
      margin-bottom: 8px;
      font-weight: normal;
      cursor: pointer;
    }

    .cancel-scope-options input[type="radio"] {
      margin-right: 6px;
      cursor: pointer;
    }

    .cancel-reason-input {
      width: 100%;
      padding: 6px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 13px;
    }

    .cancel-actions {
      margin-top: 10px;
      display: flex;
      gap: 8px;
    }

    /* Bulk selection styles */
    .bulk-selection-info {
      background: var(--accent-tint);
      border: 1px solid var(--accent-border);
      border-radius: 4px;
      padding: 10px 15px;
      margin-bottom: 15px;
      font-size: 14px;
      color: var(--accent);
      font-weight: 500;
    }

    .forecast-checkbox,
    .transaction-checkbox {
      accent-color: var(--accent);
      cursor: pointer;
      width: 18px;
      height: 18px;
    }

    #select-all-forecasts,
    #select-all-transactions {
      cursor: pointer;
      width: 18px;
      height: 18px;
    }

    .manual-match-edit {
      position: relative;
    }

    .top-match-diff {
      color: var(--text-muted);
      font-size: 11px;
    }

    .confidence-badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 3px;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
    }

    .confidence-high {
      background: var(--good-tint);
      color: var(--good);
    }

    .confidence-medium {
      background: var(--attention-tint);
      color: var(--attention);
    }

    .confidence-low {
      background: var(--danger-tint);
      color: var(--danger);
    }

  `;
}

/** Get button styles */
export function getButtonStyles(): string {
  return `
    .btn-icon {
      padding: 8px 12px;
      background: var(--accent);
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 16px;
      transition: background 0.2s;
    }

    .btn-icon:hover {
      background: var(--accent-hover);
    }

    .btn-summary {
      padding: 8px 16px;
      background: var(--good);
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s;
      margin-left: 10px;
    }

    .btn-summary:hover {
      background: var(--good);
    }
  `;
}

/** Find Match dialog body styles; the dialog itself is createModal() */
export function getModalStyles(): string {
  return `
    #match-modal.modal {
      z-index: 10000;
    }

    .match-record-badge {
      margin: 0 0 10px 0;
      border: 1px solid var(--border);
      color: var(--text);
      background: var(--surface-sunken);
    }

    .match-record-badge[data-record-type="forecast"] {
      border-style: dashed;
      border-color: var(--accent-border);
      background: var(--accent-tint);
    }

    #match-modal-select option[data-record-type="forecast"] {
      box-shadow: inset 4px 0 0 var(--accent);
    }

    #match-modal-select option[data-record-type="transaction"] {
      box-shadow: inset 4px 0 0 var(--text-muted);
    }

    .match-modal-month-nav {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 10px 0 14px 0;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }

    .match-modal-month-label {
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
      min-width: 80px;
      text-align: center;
    }

    .match-modal-forecast-month {
      margin: 0 0 10px 0;
      font-size: 13px;
      color: var(--text-muted);
      text-align: center;
    }

    .match-modal-warning {
      margin: 0 0 10px 0;
      padding: 8px 10px;
      font-size: 13px;
      color: var(--attention);
      background: var(--attention-tint);
      border: 1px solid var(--attention);
      border-radius: 4px;
    }

    .match-modal-warning[hidden] {
      display: none;
    }

    .match-modal-select {
      width: 100%;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 13px;
      background: var(--surface);
      color: var(--text);
      cursor: pointer;
    }

    .match-modal-select option {
      padding: 8px 10px;
      border-bottom: 1px solid var(--surface-sunken);
    }

    .match-modal-select option:checked {
      background: var(--accent-tint);
    }

    .match-modal-alignment {
      margin: 0;
      padding: 0;
      border: none;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .match-modal-alignment[hidden],
    .match-modal-picker[hidden] {
      display: none;
    }

    .match-modal-alignment legend {
      margin-bottom: 4px;
      color: var(--text);
    }

    .match-modal-alignment label {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      color: var(--text);
    }

    .match-modal-alignment small {
      display: block;
      color: var(--text-muted);
    }
  `;
}

/** Below the nav breakpoint the Off-amount and Transfers table rows stack as cards (#1022); the shared row needs none (#2046) */
export function getPhoneCardRowStyles(): string {
  return `
    @media (max-width: 767.98px) {
      .reconciliation-container {
        padding: 0;
      }

      .needs-review-section {
        padding: 12px;
      }

      .needs-review-subsection {
        padding: 8px;
      }

      .needs-review-section .section-header {
        flex-wrap: wrap;
        gap: 8px;
      }

      .needs-review-table thead {
        display: none;
      }

      .needs-review-table:not(.collapsed),
      .needs-review-table tbody {
        display: block;
      }

      .needs-review-table tr {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        gap: 6px 10px;
        align-items: center;
        padding: 10px;
        border-bottom: 1px solid var(--border);
      }

      .needs-review-table td {
        display: block;
        padding: 0;
        border-bottom: none;
        min-width: 0;
      }

      .needs-review-table .transfer-row {
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "desc amount"
          "meta meta"
          "actions actions";
      }

      .transfer-desc-cell { grid-area: desc; overflow-wrap: anywhere; }
      .transfer-account-cell { grid-area: meta; color: var(--text-muted); overflow-wrap: anywhere; }
      .transfer-amount-cell { grid-area: amount; text-align: right; white-space: nowrap; }
      .transfer-actions-cell { grid-area: actions; }
    }
  `;
}

/** Combine all reconciliation styles into a single style block */
export function getReconciliationStyles(): string {
  return `
    <style>
      ${getContainerStyles()}
      ${getSummaryStyles()}
      ${getSectionStyles()}
      ${getTableStyles()}
      ${getCategoryStyles()}
      ${getMatchingStyles()}
      ${getButtonStyles()}
      ${getModalStyles()}
      ${getPhoneCardRowStyles()}
      ${getTransactionRowStyles()}
      ${getMatchCompareStyles()}
    </style>
  `;
}
