/** A row's overflow menu, the UX.md Menu pattern: closed until its button opens it; public/overflow-menu.js runs it */

import { escapeHtml } from "../BaseView";

export function rowMenuItem(attributes: string, label: string): string {
  return `<button type="button" class="row-menu-item" role="menuitem" ${attributes}>${label}</button>`;
}

export interface RowMenuButton {
  html: string;
  /** Accessible name when the words don't say it, as for ⋯ */
  label?: string;
  /** Replaces the secondary button look, as the quiet ⋯ does */
  className?: string;
}

const OTHER: RowMenuButton = { html: `Other <span aria-hidden="true">▾</span>` };

export function renderRowMenu(items: string[], button: RowMenuButton = OTHER): string {
  const name = button.label ? ` aria-label="${escapeHtml(button.label)}"` : "";
  const className = button.className ?? "btn btn-secondary btn-sm";
  return `<span class="row-menu" data-overflow-menu><button type="button" class="${className}" data-action="row-menu-toggle" data-testid="row-other" aria-haspopup="menu" aria-expanded="false"${name}>${button.html}</button><span class="row-menu-list" role="menu" hidden>${items.join("")}</span></span>`;
}

export function getRowMenuStyles(): string {
  return `
    .row-menu { position: relative; display: inline-block; }

    .row-menu-list {
      position: absolute;
      top: calc(100% + 4px);
      right: 0;
      z-index: 20;
      min-width: 180px;
      display: flex;
      flex-direction: column;
      padding: var(--space-1);
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
    }

    .row-menu-list[hidden] { display: none; }

    .row-menu-list.row-menu-list-up { top: auto; bottom: calc(100% + 4px); }

    .row-menu-item {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-height: var(--target-min);
      padding: 0 var(--space-3);
      border: none;
      border-radius: 4px;
      background: none;
      color: var(--text);
      font: inherit;
      font-size: var(--text-sm);
      text-align: left;
      white-space: nowrap;
      text-decoration: none;
      cursor: pointer;
    }

    .row-menu-item:hover,
    .row-menu-item:focus-visible { background: var(--accent-tint); }

    @media (max-width: 767.98px) {
      /* The open menu takes its own line in the row, so the page scrolls to it above the bottom bar. */
      .txn-row-actions .row-menu { display: contents; }
      .txn-row-actions .row-menu > .btn,
      .txn-row-actions .row-menu-item { min-height: 44px; }
      .txn-row-actions .row-menu-list {
        position: static;
        flex-basis: 100%;
      }
    }
  `;
}
