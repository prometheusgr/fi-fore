// Active-filter chips (UX.md › Filter bar), shared by Transactions and the Forecast page.

export function getFilterChipStyles(): string {
  return `
      .filter-chips {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        margin-top: var(--space-2);
        padding-top: var(--space-3);
        border-top: 1px solid var(--border);
      }

      .filter-chips-label {
        font-size: var(--text-sm);
        color: var(--text-muted);
      }

      .filter-chip-list {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .filter-chip {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        max-width: 100%;
        padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
        border: 1px solid var(--border-strong);
        border-radius: 999px;
        background: var(--surface);
        color: var(--text);
        font: inherit;
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
        text-align: left;
        cursor: pointer;
      }

      .filter-chip:hover {
        border-color: var(--accent);
      }

      .filter-chip:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }

      .filter-chip-remove {
        color: var(--text-muted);
        font-size: var(--text-base);
        line-height: 1;
      }
`;
}
