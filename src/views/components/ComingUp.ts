import { escapeHtml, formatMoney } from "../BaseView";
import { renderEmptyState } from "./EmptyState";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { frequencyLabel } from "../../utils/forecastApplicability";
import type { ComingUpItem } from "../../services/comingUp";
import { COMING_UP_HORIZON_MONTHS } from "../../models/Forecast";

const FREQUENCY_WORDS: Record<ComingUpItem["frequency"], string> = {
  yearly: "yearly",
  quarterly: "quarterly",
  once: "one-time",
  monthly: "monthly",
};

export function frequencyWord(item: ComingUpItem): string {
  return item.interval_months ? frequencyLabel(item) : FREQUENCY_WORDS[item.frequency];
}

export function renderComingUpAmount(item: ComingUpItem): string {
  return `<span class="coming-up-amount is-forecast">${formatMoney(item.amount)}</span>`;
}

// "Dec 2026 · Property tax $3,200.00 · yearly": one line Charges and Home both use.
export function renderComingUpLine(item: ComingUpItem): string {
  return `<span class="coming-up-month">${formatMonthDisplay(item.month, "short")}</span> · ${escapeHtml(item.label)} ${renderComingUpAmount(item)} <span class="coming-up-frequency">· ${frequencyWord(item)}</span>`;
}

export function renderComingUpList(items: ComingUpItem[]): string {
  const body =
    items.length === 0
      ? renderEmptyState({
          message: `Nothing big or irregular in the next ${COMING_UP_HORIZON_MONTHS} months.`,
          actionLabel: "Add a yearly or one-time bill",
          action: "add-forecast",
          quiet: true,
        })
      : `<ol class="coming-up-list">${items
          .map((item) => `<li data-testid="coming-up-item" data-month="${escapeHtml(item.month)}">${renderComingUpLine(item)}</li>`)
          .join("")}</ol>`;
  return `
    <section class="coming-up" data-testid="coming-up" aria-labelledby="coming-up-heading">
      <h2 id="coming-up-heading">Coming up <span class="coming-up-horizon">next ${COMING_UP_HORIZON_MONTHS} months</span></h2>
      ${body}
    </section>
  `;
}

export function getComingUpStyles(): string {
  return `
    .coming-up { margin: 0 0 20px; padding: 16px 20px; background: var(--surface); border-radius: var(--card-radius); box-shadow: var(--card-shadow); }
    .coming-up h2 { margin: 0 0 8px; font-size: 1.1rem; }
    .coming-up-horizon { color: var(--text-muted); font-weight: normal; font-size: 0.85rem; }
    .coming-up-list { margin: 0; padding: 0; list-style: none; }
    .coming-up-list li { padding: 4px 0; border-bottom: 1px solid var(--border); }
    .coming-up-list li:last-child { border-bottom: none; }
    .coming-up-month { color: var(--text-muted); font-variant-numeric: tabular-nums; }
    .coming-up-amount { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .coming-up-frequency { color: var(--text-muted); font-size: 0.85rem; }
    .coming-up .page-empty-state { padding: 1rem; }
  `;
}
