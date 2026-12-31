import { escapeHtml, formatMoney } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import type { NeedsFirstReading } from "../../services/needsFirstReading";

export const NEEDS_FIRST_DISMISS_URL = "/api/mix/needs-first/dismiss";

function renderParts(reading: NeedsFirstReading): string {
  if (reading.parts.length === 0) return "";
  const parts = reading.parts.map((part) => `${escapeHtml(part.category)} ${part.share}%`).join(", ");
  return `<p class="needs-first-parts" data-testid="needs-first-parts">Largest parts of Needs: ${parts}</p>`;
}

function renderFact(label: string, amount: number): string {
  return `<div class="needs-first-fact"><dt>${label}</dt><dd title="${formatMoney(amount)}">${formatMoney(amount, { whole: true })}</dd></div>`;
}

// PRODUCT.md › Stance: the gap in dollars and the income where it closes, one fact per line; never the lever.
export function renderNeedsFirst(reading: NeedsFirstReading | null | undefined): string {
  if (!reading) return "";
  const first = formatMonthDisplay(reading.months[0]);
  const last = formatMonthDisplay(reading.months[reading.months.length - 1]);
  return `
    <section class="budget-ratio-summary-widget needs-first" data-testid="needs-first" aria-labelledby="needs-first-title">
      <div class="widget-header needs-first-header">
        <h3 id="needs-first-title">Needs come first</h3>
        <button type="button" class="btn btn-secondary btn-sm" data-testid="needs-first-dismiss"
          hx-post="${NEEDS_FIRST_DISMISS_URL}" hx-target="closest .needs-first" hx-swap="outerHTML">Dismiss</button>
      </div>
      <p class="needs-first-window">Average month, ${first} to ${last}</p>
      <dl class="needs-first-figures" data-testid="needs-first-facts">
        ${renderFact("Needs", reading.needs)}
        ${renderFact(`${reading.benchmark}% of income`, reading.line)}
        ${renderFact("Above the line", reading.aboveLine)}
        ${renderFact(`Income where Needs is ${reading.benchmark}%`, reading.incomeWhereOnLine)}
      </dl>
      ${renderParts(reading)}
      <p class="ratio-footnote">The line is ${reading.benchmark}% of income, the Needs share typical for your income band: pre-tax income, derived by fi-fore from the BLS Consumer Expenditure Survey 2024. Needs sat above it ${reading.months.length} months running.</p>
    </section>
  `;
}

export function getNeedsFirstStyles(): string {
  return `
    .needs-first-header { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); }
    .needs-first-window { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
    .needs-first-parts { margin: 0 0 var(--space-3); }
    .needs-first-figures { max-width: 28rem; margin: 0 0 var(--space-3); }
    .needs-first-fact { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-1) 0; border-bottom: 1px solid var(--border); }
    .needs-first-fact:last-child { border-bottom: 0; }
    .needs-first-fact dt { color: var(--text); }
    .needs-first-fact dd { margin: 0; font-variant-numeric: tabular-nums; text-align: right; }
  `;
}
